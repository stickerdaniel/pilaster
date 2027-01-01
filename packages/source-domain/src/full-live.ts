import * as Clock from 'effect/Clock';
import * as Effect from 'effect/Effect';
import * as Latch from 'effect/Latch';
import * as Schedule from 'effect/Schedule';
import { isWhole, journalFor, lookOf, type Look } from './filled.ts';
import type { Listed } from './origin.ts';
import { withStoreOfGuards } from './reader.ts';
import { STILL_FILLS, WhileFilling } from './standing.ts';
import { openEventsInMemory } from './store.ts';
import { whole } from './whole-live.ts';

interface Wait {
	readonly since: number;
	readonly full: Latch.Latch;
	isLooking: boolean;
	hasGivenUp: boolean;
}

export const PATIENCE = 5_000;
const LOOKS_FOR = '5 minutes';
const AFTER_A_FAILURE = { schedule: Schedule.spaced('10 seconds'), times: 30 };

const waits = new WeakMap<Look, Wait>();

const lookFor = (listed: Listed, look: Look, wait: Wait) => {
	const { resourceName, shape } = listed;
	const looks = Effect.map(whole(listed), () => isWhole(look)).pipe(
		Effect.repeat({ until: (isFull) => isFull, schedule: Schedule.spaced('1 second') }),
		Effect.andThen(Latch.open(wait.full))
	);
	const isFilling = Effect.map(
		journalFor(listed),
		(journal) => journal !== undefined && look.lookedAt === undefined
	);
	const givesUp = Effect.andThen(Effect.sleep(LOOKS_FOR), isFilling).pipe(
		Effect.repeat({ while: (isFilling) => isFilling }),
		Effect.andThen(
			Effect.logWarning(
				`The server cannot tell whether the list ${resourceName} has every record, so nobody can save a new value in ${(shape.unique ?? []).join(' or ')}. It needs the saved events in the database of the tables, and a first value for each new field`
			)
		)
	);
	return Effect.raceFirst(looks, givesUp).pipe(
		Effect.sandbox,
		Effect.tapError((cause) =>
			Effect.logWarning(`Nobody could look whether the list ${resourceName} is full`, cause)
		),
		Effect.retry(AFTER_A_FAILURE),
		Effect.ignore,
		Effect.ensuring(
			Effect.sync(() => {
				wait.isLooking = false;
				wait.hasGivenUp = true;
			})
		)
	);
};

const isFullWithin = Effect.fnUntraced(function* (listed: Listed, patience: Effect.Effect<number>) {
	const manner = yield* WhileFilling;
	if (manner === 'passes' || (yield* openEventsInMemory)) return true;
	const { look } = yield* lookOf(listed);
	const now = yield* Clock.currentTimeMillis;
	const wait = waits.get(look) ?? {
		since: now,
		full: Latch.makeUnsafe(),
		isLooking: false,
		hasGivenUp: false
	};
	waits.set(look, wait);
	if (Latch.isOpen(wait.full)) return true;
	if (!wait.isLooking) {
		wait.isLooking = true;
		yield* Effect.forkDetach(lookFor(listed, look, wait));
	}
	const most = yield* patience;
	if (manner === 'pauses' && most > 0 && !wait.hasGivenUp) return yield* Effect.die(STILL_FILLS);
	const left = wait.since + most - now;
	if (left > 0) yield* Effect.timeoutOption(wait.full.await, left);
	return Latch.isOpen(wait.full);
});

export const isFull = (listed: Listed, patience = Effect.succeed(PATIENCE)) =>
	withStoreOfGuards(isFullWithin(listed, patience));
