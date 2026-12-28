import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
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
	let begun: typeof Presence.Service | undefined;
	const begin = once.withPermits(1)(
		Effect.gen(function* () {
			const loaded = yield* Effect.promise(load);
			if (loaded) begun ??= yield* Scope.provide(loaded.presence(ask, again), scope);
			return begun;
		})
	);
	const streamOf = <A, R>(
		from: (begun: typeof Presence.Service) => Stream.Stream<A, never, R>
	): Stream.Stream<A, never, R> =>
		Stream.unwrap(Effect.map(begin, (begun) => (begun ? from(begun) : Stream.empty)));
	return Presence.of({
		open: (at) => Effect.flatMap(begin, (begun) => begun?.open(at) ?? ask()),
		hold: (at) => streamOf(({ hold }) => hold(at)),
		who: streamOf(({ who }) => who),
		leave: Effect.suspend(() => begun?.leave ?? Effect.void)
	});
});
