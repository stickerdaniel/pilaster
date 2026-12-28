import * as Clock from 'effect/Clock';
import * as SecureRandom from 'effect/crypto/SecureRandom';
import * as Effect from 'effect/Effect';
import * as Fiber from 'effect/Fiber';
import * as FetchHttpClient from 'effect/http/FetchHttpClient';
import * as Queue from 'effect/Queue';
import * as Scheduler from 'effect/Scheduler';
import type * as Scope from 'effect/Scope';
import * as Stream from 'effect/Stream';
import * as SubscriptionRef from 'effect/SubscriptionRef';
import { Query, Router } from 'effect/ui';
import { SHOWN_FOR, type HereWord, type Pulse } from '#repo/core/internal';
import { TabEvents, type Ask, type Presence, type Spot, type Who } from './here.ts';

const [AWAY, IN_TURN] = ['60 seconds', '5 seconds'] as const;
const REPEATED = 25_000;

type Known = Pick<Pulse, 'here'> | undefined;

const listen = (on: EventTarget, name: string, heard: (event: Event) => void) =>
	Effect.acquireRelease(
		Effect.sync(() => {
			on.addEventListener(name, heard);
		}),
		() => Effect.sync(() => on.removeEventListener(name, heard))
	);

const changesOf = ({ get, subscribe }: Query.Signal) =>
	Stream.callback<boolean>((queue) =>
		Effect.acquireRelease(
			Effect.sync(() => {
				Queue.offerUnsafe(queue, get());
				return subscribe((now) => Queue.offerUnsafe(queue, now));
			}),
			(release) => Effect.sync(release)
		)
	);

const isSame = (one: HereWord, other: HereWord) => JSON.stringify(one) === JSON.stringify(other);

export const presence = Effect.fnUntraced(function* (
	ask: Ask,
	again: Effect.Effect<void>
): Effect.fn.Return<typeof Presence.Service, never, Scope.Scope> {
	const scope = yield* Effect.scope;
	const run = Effect.runForkWith(yield* Effect.context());
	const visibility = yield* Query.Visibility;
	const events = yield* TabEvents;
	const fetch = yield* FetchHttpClient.Fetch;
	const told = yield* SubscriptionRef.make<Who | null>(null);
	const tab = SecureRandom.uuidV4Unsafe();
	let isGone = false;
	let typed = false;
	let turn = 0;
	let before: Effect.Effect<unknown> = Effect.void;
	let edited: Spot | null = null;
	let last: { readonly word: HereWord; readonly at: number; readonly known: Known } | null = null;
	const inTurn = <A, E, R>(call: Effect.Effect<A, E, R>) =>
		Effect.gen(function* () {
			const waits = Effect.timeoutOption(before, IN_TURN);
			const fiber = yield* Effect.forkIn(Effect.andThen(waits, call), scope);
			before = Fiber.await(fiber);
			return yield* Fiber.join(fiber);
		});
	const isAt = (one: Spot | null | undefined, { resource, id }: Spot) =>
		one?.resource === resource && one.id === id;
	const leave = Effect.suspend(() => {
		if (!edited) return Effect.void;
		const { resource, id } = edited;
		edited = null;
		last = null;
		return Effect.ignore(ask({ _tag: 'Left', tab, resource, id }));
	});
	const outlives = (...[to, init]: Parameters<typeof fetch>) =>
		fetch(to, { ...init, keepalive: true, signal: null });
	const leaveNow = () => {
		run(Effect.provideService(leave, FetchHttpClient.Fetch, outlives as typeof fetch), {
			scheduler: new Scheduler.MixedScheduler('sync')
		});
	};
	yield* listen(events, 'pagehide', () => {
		isGone = true;
		leaveNow();
	});
	yield* listen(events, 'pageshow', (event) => {
		isGone = false;
		if ('persisted' in event && event.persisted) run(again);
	});
	return {
		leave: Effect.sync(leaveNow),
		open: ({ resource, id, edits }) =>
			inTurn(
				Effect.gen(function* () {
					const spot = { resource, id };
					const hidden = typed && !visibility.get();
					const word: HereWord = edits
						? { _tag: 'Edits', tab, ...spot, hidden }
						: { _tag: 'Reads', ...spot };
					const now = yield* Clock.currentTimeMillis;
					if (last && isSame(last.word, word) && now - last.at < REPEATED)
						return { ...(yield* ask()), ...last.known };
					if (edits) edited = spot;
					const asked = turn;
					const answer = yield* ask(word);
					if (asked !== turn) return answer;
					const at = yield* Clock.currentTimeMillis;
					const { here } = answer;
					if (here) yield* SubscriptionRef.set(told, { ...spot, ...here });
					const known = here ? { here } : isAt(last?.word, spot) ? last?.known : undefined;
					last = { word, at, known };
					return { ...answer, ...known };
				})
			),
		hold: (spot) =>
			Stream.unwrap(
				Effect.gen(function* () {
					const router = yield* Router.Router;
					yield* Effect.addFinalizer(() =>
						Effect.forkIn(
							inTurn(Effect.suspend(() => (isAt(edited, spot) ? leave : Effect.void))),
							scope
						)
					);
					const keeps = Effect.suspend(() => {
						typed = !isGone && router.blocked();
						return typed ? again : Effect.void;
					});
					return changesOf(visibility).pipe(
						Stream.switchMap((visible) => (visible ? Stream.empty : Stream.tick(AWAY))),
						Stream.mapEffect(() => keeps),
						Stream.drain
					);
				})
			),
		who: SubscriptionRef.changes(told).pipe(
			Stream.switchMap((who) =>
				Stream.concat(
					Stream.succeed(who),
					Stream.fromEffect(Effect.as(Effect.sleep(`${SHOWN_FOR} seconds`), null))
				)
			),
			Stream.ensuring(
				Effect.suspend(() => {
					turn += 1;
					last = null;
					return SubscriptionRef.set(told, null);
				})
			)
		)
	};
});
