import * as Clock from 'effect/Clock';
import * as Effect from 'effect/Effect';
import * as Latch from 'effect/Latch';
import * as Schedule from 'effect/Schedule';
import { isWhole, lookOf, type Look } from './filled.ts';
import type { Listed } from './origin.ts';
import { withStoreOfGuards } from './reader.ts';
import { openEventsInMemory } from './store.ts';
import { whole } from './whole-live.ts';

interface Wait {
	readonly since: number;
	readonly full: Latch.Latch;
	isLooking: boolean;
}

const PATIENCE = 5_000;
const LOOKS_FOR = '5 minutes';

const waits = new WeakMap<Look, Wait>();

const lookFor = (listed: Listed, look: Look, wait: Wait) => {
	const { resourceName, shape } = listed;
	return Effect.map(whole(listed), () => isWhole(look)).pipe(
		Effect.repeat({ until: (isFull) => isFull, schedule: Schedule.spaced('1 second') }),
		Effect.andThen(Latch.open(wait.full)),
		Effect.timeoutOrElse({
			duration: LOOKS_FOR,
			orElse: () =>
				Effect.logWarning(
					`The server cannot tell whether the list ${resourceName} has every record, so nobody can save a new value in ${(shape.unique ?? []).join(' or ')}. It needs the saved events in the database of the tables, and a first value for each new field`
				)
		}),
		Effect.catchCause((cause) =>
			Effect.logWarning(`Nobody could look whether the list ${resourceName} is full`, cause)
		),
		Effect.ensuring(
			Effect.sync(() => {
				wait.isLooking = false;
			})
		)
	);
};

const isFullWithin = Effect.fnUntraced(function* (listed: Listed, patience: number) {
	if (yield* openEventsInMemory) return true;
	const { look } = yield* lookOf(listed);
	const now = yield* Clock.currentTimeMillis;
	const wait = waits.get(look) ?? { since: now, full: Latch.makeUnsafe(), isLooking: false };
	waits.set(look, wait);
	if (Latch.isOpen(wait.full)) return true;
	if (!wait.isLooking) {
		wait.isLooking = true;
		yield* Effect.forkDetach(lookFor(listed, look, wait));
	}
	const left = wait.since + patience - now;
	if (left > 0) yield* Effect.timeoutOption(wait.full.await, left);
	return Latch.isOpen(wait.full);
});

export const isFull = (listed: Listed, patience = PATIENCE) =>
	withStoreOfGuards(isFullWithin(listed, patience));
