import { availableParallelism } from 'node:os';
import type { Clock } from 'effect/Clock';
import * as Effect from 'effect/Effect';
import * as Schedule from 'effect/Schedule';
import type { Scope } from 'effect/Scope';
import { expect } from 'vitest';
import { endingBefore, type Ending } from './ending.ts';
import { eventually } from './erasing.ts';
import { makeTime } from './time.ts';

const [PART, PARTS] = (process.env['CRASHES'] ?? '').replace('all', '1/1').split('/').map(Number);
const A_FEW = 5;
const LEASE_OVER = '70 seconds';
const AT_ONCE = Math.min(5, availableParallelism());

interface Shop {
	readonly stop: Effect.Effect<void>;
}

interface Found {
	readonly removed: boolean;
	readonly deletion?: { readonly state: string } | undefined;
}

interface Crashing<S extends Shop, Failure> {
	readonly open: Effect.Effect<
		{
			readonly places: Effect.Effect<readonly string[], Failure>;
			readonly quiet: (patience: '120 seconds') => Effect.Effect<unknown, Failure>;
			readonly serve: (options: {
				readonly clock?: Clock;
				readonly ending?: Ending;
				readonly version?: number;
			}) => Effect.Effect<S, Failure, Scope>;
		},
		Failure,
		Scope
	>;
	readonly prepare: (shop: S) => Effect.Effect<unknown, Failure, Scope>;
	readonly remove: (shop: S) => Effect.Effect<unknown, Failure>;
	readonly find: (shop: S) => Effect.Effect<Found | null, Failure>;
	readonly mistakes?: (shop: S) => Effect.Effect<readonly string[], Failure>;
}

const crashedBefore = <S extends Shop, Failure>({
	open,
	prepare,
	remove,
	find,
	mistakes = () => Effect.succeed([])
}: Crashing<S, Failure>) =>
	Effect.fnUntraced(function* (write: number, version: number) {
		const { places, quiet, serve } = yield* open;
		const ending = endingBefore(write);
		const stateIn = (shop: S) => Effect.map(find(shop), (found) => found?.deletion?.state);
		const first = yield* serve({ ending });
		yield* prepare(first);
		yield* Effect.sleep('1 second');
		yield* ending.begin;
		yield* Effect.forkScoped(Effect.exit(remove(first)));
		yield* Effect.raceFirst(
			ending.ended,
			Effect.repeat(
				Effect.suspend(() => stateIn(first)),
				{
					until: (state) => state === 'finished' && !ending.isOff(),
					schedule: Schedule.spaced('200 millis')
				}
			)
		).pipe(Effect.timeout('60 seconds'));
		if (!ending.isOff()) yield* Effect.sleep('2 seconds');
		yield* ending.rest;
		const { names } = ending;
		const leftIn = (shop: S) =>
			Effect.map(Effect.all([places, mistakes(shop)]), (found) => found.flat());
		if (!ending.isOff())
			return { write, name: 'no end', names, left: yield* leftIn(first), early: false };
		yield* Effect.forkDetach(first.stop);
		yield* Effect.sleep('1 second');
		const { clock, jump } = yield* makeTime;
		const next = yield* serve({ version, clock });
		const found = yield* find(next);
		const early = found?.deletion?.state === 'finished' && (yield* places).length > 0;
		yield* jump(LEASE_OVER);
		const isRemoved = Effect.map(find(next), (found) => found?.removed === true);
		yield* Effect.raceFirst(
			eventually(isRemoved, (isThere) => isThere, '120 seconds'),
			quiet('120 seconds')
		);
		if (!(yield* isRemoved)) yield* remove(next);
		yield* eventually(stateIn(next), (state) => state === 'finished', '120 seconds');
		return { write, name: names.at(-1) ?? '', names, left: yield* leftIn(next), early };
	}, Effect.scoped);

export const leavesNothing = <S extends Shop, Failure>(
	crashing: Crashing<S, Failure>,
	version: number
) =>
	Effect.gen(function* () {
		const crashed = crashedBefore(crashing);
		const whole = yield* crashed(Number.POSITIVE_INFINITY, version);
		const writes = whole.names.length;
		expect(whole.left).toEqual([]);
		const chosen = PARTS
			? Array.from({ length: writes }, (_, index) => index + 1).filter(
					(write) => write % PARTS === Number(PART) % PARTS
				)
			: Array.from({ length: A_FEW }, (_, index) =>
					Math.ceil(((index + (version + 1) / 2) * writes) / A_FEW)
				);
		const ends = yield* Effect.forEach(
			chosen,
			(write) =>
				Effect.tap(crashed(write, version), ({ name, left }) =>
					Effect.sync(() =>
						console.log(`${write} of ${writes}, ${name}: ${left.length} left ${left.join(', ')}`)
					)
				),
			{ concurrency: AT_ONCE }
		);
		expect(ends.filter(({ left, early }) => left.length > 0 || early)).toEqual([]);
	});

export const PATIENCE = PARTS ? 3_000_000 : 240_000;
