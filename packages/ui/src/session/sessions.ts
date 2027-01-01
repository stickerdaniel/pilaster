import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Fiber from 'effect/Fiber';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import * as KeyValueStore from 'effect/persistence/KeyValueStore';
import * as Schedule from 'effect/Schedule';
import * as Schema from 'effect/Schema';
import * as Semaphore from 'effect/Semaphore';
import * as Stream from 'effect/Stream';
import * as SubscriptionRef from 'effect/SubscriptionRef';
import { Query, QueryPersistence, Router } from 'effect/ui';
import type { LogoSource } from '../logo.ts';
import { layerWithoutNarrowedCounts } from './kept-counts.ts';

const STORED = 'session';
const KEPT = 'signed-in/';
export const keptUntilSignOut = (person: string) => `${KEPT}${encodeURIComponent(person)}/`;
const LEAVING = '/sign-out';

const Session = Schema.Struct({ person: Schema.String, token: Schema.String });
export type Session = typeof Session.Type;

const codec = Schema.fromJsonString(Session);

const Text = Schema.Struct({ title: Schema.String, text: Schema.String });

export const SignInTexts = Schema.Struct({ first: Text, ended: Text });
export type SignInTexts = typeof SignInTexts.Type;

const USUAL_TEXTS: SignInTexts = {
	first: { title: 'Sign in', text: 'Sign in to open the admin.' },
	ended: {
		title: 'Your session has ended',
		text: 'Sign in again to go on where you left off. If somebody else signs in, what you typed will be discarded.'
	}
};

interface SessionState {
	readonly session: Session | null;
	readonly ended: boolean;
	readonly turn: number;
}

export interface SessionOptions {
	readonly ended: Schema.Constraint;
	readonly home: string;
	readonly logo?: LogoSource | undefined;
	readonly texts?: Partial<SignInTexts>;
	readonly signOut?: (token: string) => Effect.Effect<unknown, unknown>;
}

export class Sessions extends Context.Service<
	Sessions,
	{
		readonly state: SubscriptionRef.SubscriptionRef<SessionState>;
		readonly isEnded: (failure: unknown) => boolean;
		readonly signIn: (session: Session) => Effect.Effect<void>;
		readonly signOut: (person: string) => Effect.Effect<void>;
		readonly followStore: Effect.Effect<void>;
		readonly isStored: Effect.Effect<boolean>;
		readonly texts: SignInTexts;
		readonly logo: LogoSource | undefined;
	}
>()('ui/Sessions') {
	static readonly layer = (options: SessionOptions) =>
		Layer.effect(
			Sessions,
			Effect.gen(function* () {
				const { signOut } = options;
				const scope = yield* Effect.scope;
				const router = yield* Router.Router;
				const store = yield* KeyValueStore.KeyValueStore;
				let known = yield* Effect.orElseSucceed(store.get(STORED), () => undefined);
				const knownSession = () => Option.getOrNull(Schema.decodeUnknownOption(codec)(known));
				const keep = (session: Session | null) => {
					const text = session ? Schema.encodeSync(codec)(session) : undefined;
					const kept = text === undefined ? store.remove(STORED) : store.set(STORED, text);
					return Effect.ignore(Effect.tap(kept, () => Effect.sync(() => (known = text))));
				};
				const state = yield* SubscriptionRef.make<SessionState>({
					session: knownSession(),
					ended: false,
					turn: 0
				});
				const become = (session: Session | null) =>
					SubscriptionRef.update(state, ({ turn }) => ({ session, ended: false, turn: turn + 1 }));
				const isEnded = Schema.is(
					Schema.TaggedStruct('Denied', { error: Schema.toType(options.ended) })
				);
				const goHome = router.navigate(options.home, { replace: true });
				const isLeaving = () => router.location().url === LEAVING;
				const close = Effect.gen(function* () {
					yield* become(null);
					yield* Effect.repeat(Effect.yieldNow, { while: router.blocked }).pipe(
						Effect.timeoutOption('1 second')
					);
					yield* goHome;
				});
				const leave = Effect.andThen(keep(null), close);
				const endOnServer = ({ token }: Session) =>
					signOut
						? Effect.suspend(() => signOut(token)).pipe(
								Effect.retry({ times: 2, schedule: Schedule.spaced('1 second') }),
								Effect.catchCause((cause) =>
									Effect.logWarning('The server did not end the session', cause)
								),
								Effect.forkIn(scope)
							)
						: Effect.void;
				const follow = Effect.gen(function* () {
					const stored = yield* store.get(STORED);
					if (stored === known) return;
					known = stored;
					const { session: before } = yield* SubscriptionRef.get(state);
					const next = knownSession();
					if (before && before.person !== next?.person) yield* close;
					if (next) yield* become(next);
				}).pipe(Effect.ignore);
				const enter = Effect.fn(function* (session: Session) {
					const { session: before } = yield* SubscriptionRef.get(state);
					if (before && before.person !== session.person) yield* leave;
					if (isLeaving()) yield* goHome;
					yield* keep(session);
					yield* become(session);
				});
				if (isLeaving() && knownSession() === null) yield* goHome;
				const oneAtATime = yield* Semaphore.make(1);
				const toTheEnd = (step: Effect.Effect<void>) =>
					Effect.flatMap(Effect.forkIn(oneAtATime.withPermits(1)(step), scope), Fiber.join);
				return {
					state,
					isEnded,
					texts: { ...USUAL_TEXTS, ...options.texts },
					logo: options.logo,
					signIn: (session) => toTheEnd(enter(session)),
					signOut: (person) =>
						toTheEnd(
							Effect.gen(function* () {
								yield* follow;
								const { session } = yield* SubscriptionRef.get(state);
								if (session?.person !== person) return;
								yield* endOnServer(session);
								yield* leave;
							})
						),
					followStore: toTheEnd(follow),
					isStored: store.get(STORED).pipe(
						Effect.map((stored) => stored === known),
						Effect.orElseSucceed(() => true)
					)
				};
			})
		);
}

const keptFor = (person: string) =>
	Layer.effect(
		KeyValueStore.KeyValueStore,
		Effect.gen(function* () {
			const store = yield* KeyValueStore.KeyValueStore;
			const { state } = yield* Sessions;
			const own = keptUntilSignOut(person);
			const keys = yield* Effect.orElseSucceed(store.keys, () => []);
			const foreign = keys.filter((key) => key.startsWith(KEPT) && !key.startsWith(own));
			yield* Effect.ignore(Effect.forEach(foreign, store.remove));
			yield* Effect.addFinalizer(() =>
				Effect.flatMap(SubscriptionRef.get(state), ({ session }) =>
					session?.person === person ? Effect.void : Effect.ignore(store.clearPrefix(own))
				)
			);
			return KeyValueStore.prefix(store, own);
		})
	);

export class Caller extends Context.Service<
	Caller,
	{
		readonly token: Effect.Effect<string>;
		readonly isStored: Effect.Effect<boolean>;
		readonly whileSignedIn: <A, E, R>(call: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
		readonly followSignedIn: <A, E, R>(changes: Stream.Stream<A, E, R>) => Stream.Stream<A, E, R>;
	}
>()('ui/Caller') {
	static readonly layer = (person: string) => {
		const caller = Layer.effect(
			Caller,
			Effect.map(Sessions, ({ state, isEnded, isStored }) => {
				const signedIn = SubscriptionRef.changes(state).pipe(
					Stream.filter(({ session, ended }) => session?.person === person && !ended),
					Stream.runHead,
					Effect.map(Option.getOrThrow)
				);
				const end = (used: number) =>
					SubscriptionRef.update(state, (now) =>
						now.turn === used ? { ...now, ended: true } : now
					);
				const endWith = (turn: number) => (failure: unknown) =>
					isEnded(failure) ? end(turn) : Effect.void;
				const followSignedIn = <A, E, R>(changes: Stream.Stream<A, E, R>): Stream.Stream<A, E, R> =>
					Stream.unwrap(
						Effect.map(signedIn, ({ turn }) => Stream.tapError(changes, endWith(turn)))
					).pipe(
						Stream.catch((failure) =>
							isEnded(failure) ? followSignedIn(changes) : Stream.fail(failure)
						)
					);
				return {
					followSignedIn,
					isStored,
					token: Effect.flatMap(SubscriptionRef.get(state), ({ session }) =>
						session?.person === person ? Effect.succeed(session.token) : Effect.never
					),
					whileSignedIn: (call) =>
						signedIn.pipe(
							Effect.flatMap(({ turn }) => Effect.tapError(call, endWith(turn))),
							Effect.retry({ while: isEnded })
						)
				};
			})
		);
		const cache = Query.layer({ idleTimeToLive: '1 hour' }).pipe(
			Layer.provide(QueryPersistence.layerKvs({ prefix: 'counts', maxAge: '30 days' })),
			Layer.provide(layerWithoutNarrowedCounts),
			Layer.provide(keptFor(person))
		);
		return Layer.merge(caller, cache);
	};
}
