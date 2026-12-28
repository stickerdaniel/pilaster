import * as Context from 'effect/Context';
import * as Deferred from 'effect/Deferred';
import * as Effect from 'effect/Effect';
import * as Schedule from 'effect/Schedule';
import * as Schema from 'effect/Schema';
import * as Scope from 'effect/Scope';
import * as Semaphore from 'effect/Semaphore';
import * as Stream from 'effect/Stream';
import type { Router } from 'effect/ui';
import { WhoIsHere, type HereWord, type Pulse } from '#repo/core/internal';
import type * as Late from '../late-here.ts';

const spot = { resource: Schema.String, id: Schema.String };
export type Spot = Schema.Struct<typeof spot>['Type'];

export const HereArgs = Schema.Struct({ ...spot, edits: Schema.Boolean });
type HereArgs = typeof HereArgs.Type;

export const Who = Schema.Struct({ ...spot, ...WhoIsHere.fields });
export type Who = typeof Who.Type;
export type Ask = (word?: HereWord) => Effect.Effect<Pulse, unknown>;

export const TabEvents = Context.Reference<EventTarget>('ui/TabEvents', {
	defaultValue: () => (typeof window === 'undefined' ? new EventTarget() : window)
});

export class Presence extends Context.Service<
	Presence,
	{
		readonly open: (at: HereArgs) => Effect.Effect<Pulse, unknown>;
		readonly hold: (at: Spot) => Stream.Stream<never, never, Router.Router>;
		readonly who: Stream.Stream<Who | null>;
		readonly leave: Effect.Effect<void>;
	}
>()('ui/Presence') {}

let late: typeof Late | undefined;

const load = async () => (late ??= await import('../late-here.ts').catch(() => undefined));

export const lateHere = () => late;

export const presence = Effect.fnUntraced(function* (ask: Ask, again: Effect.Effect<void>) {
	const scope = yield* Effect.scope;
	const once = yield* Semaphore.make(1);
	const ready = yield* Deferred.make<typeof Presence.Service>();
	let begun: typeof Presence.Service | undefined;
	let missed = false;
	const begin = once.withPermits(1)(
		Effect.gen(function* () {
			const loaded = yield* Effect.promise(load);
			if (!loaded) return;
			begun ??= yield* Scope.provide(loaded.presence(ask, again), scope);
			yield* Deferred.succeed(ready, begun);
			return begun;
		})
	);
	const found = Effect.gen(function* () {
		const tries = Effect.repeat(begin, Schedule.spaced('30 seconds'));
		const begun = yield* Effect.raceFirst(
			Deferred.await(ready),
			Effect.andThen(tries, Effect.never)
		);
		if (missed) {
			missed = false;
			yield* again;
		}
		return begun;
	});
	const streamOf = <A, R>(
		from: (begun: typeof Presence.Service) => Stream.Stream<A, never, R>
	): Stream.Stream<A, never, R> => Stream.unwrap(Effect.map(found, from));
	return Presence.of({
		open: (at) =>
			Effect.flatMap(begin, (begun) => {
				if (begun) return begun.open(at);
				missed = true;
				return ask();
			}),
		hold: (at) => streamOf(({ hold }) => hold(at)),
		who: streamOf(({ who }) => who),
		leave: Effect.suspend(() => begun?.leave ?? Effect.void)
	});
});
