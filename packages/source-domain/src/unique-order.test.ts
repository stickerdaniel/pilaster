import * as Deferred from 'effect/Deferred';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Fiber from 'effect/Fiber';
import * as Scope from 'effect/Scope';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { endingBefore } from './testing/ending.ts';
import { clubOn, SORTS, withCrew } from './testing/members.ts';
import { startPostgres } from './testing/postgres.ts';

const databases = Scope.makeUnsafe();
let postgres: Effect.Success<typeof startPostgres>;
beforeAll(async () => {
	postgres = await Effect.runPromise(Effect.provideService(startPostgres, Scope.Scope, databases));
}, 60_000);
afterAll(() => Effect.runPromise(Scope.close(databases, Exit.void)));

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

const X = 'x@club.test';
const BOTH = ['first', 'second'];
const STEPS = ['create', 'rename'] as const;
const OF_THE_RECORDS = /\.(Crew|Member|Visitor|PilasterTaken)Aggregate\//;
const WRITES = new RegExp(`${OF_THE_RECORDS.source}.* (put|delete|transaction)$`);

describe.concurrent.each(SORTS)('a unique email, $label', (sort) => {
	const { crewThere, holding } = withCrew(sort);
	const taking = (
		{ ada }: Parameters<typeof crewThere>[0],
		step: (typeof STEPS)[number],
		id: string
	): Effect.Effect<unknown, unknown> =>
		step === 'create'
			? ada.CreateMember({ id, name: id, ...holding(X) })
			: ada.UpdateMember({ id, revision: 1, changes: holding(X) });
	const ready = Effect.fnUntraced(function* (
		club: Parameters<typeof crewThere>[0],
		step: (typeof STEPS)[number]
	) {
		yield* crewThere(club);
		if (step === 'rename')
			for (const id of BOTH)
				yield* club.ada.CreateMember({ id, name: id, email: `${id}@old.test` });
	});

	test('twenty creates at once leave one member', () =>
		run(
			Effect.gen(function* () {
				const serve = yield* clubOn(postgres, sort);
				const club = yield* serve();
				yield* crewThere(club);
				const ids = Array.from({ length: 20 }, (_, index) => `m${index}`);
				const ends = yield* Effect.forEach(ids, (id) => Effect.result(taking(club, 'create', id)), {
					concurrency: 'unbounded'
				});
				expect(ends.filter(({ _tag }) => _tag === 'Success')).toHaveLength(1);
				expect(yield* club.holdersOf(X, ids)).toHaveLength(1);
			})
		));

	test.each(STEPS)('a %s whose commit reached one of its streams holds the value', (step) =>
		run(
			Effect.gen(function* () {
				const reached = yield* Deferred.make<void>();
				const isOpen = yield* Deferred.make<void>();
				let committed: number | undefined;
				const serve = yield* clubOn(postgres, sort);
				const club = yield* serve({
					hold: (object, method) =>
						Effect.suspend(() => {
							if (method !== 'txCommit' || committed === undefined || !OF_THE_RECORDS.test(object))
								return Effect.void;
							committed += 1;
							return committed === (sort.crew ? 2 : 1)
								? Effect.andThen(Deferred.succeed(reached, undefined), Deferred.await(isOpen))
								: Effect.void;
						})
				});
				yield* ready(club, step);
				committed = 0;
				const first = yield* Effect.forkChild(Effect.result(taking(club, step, 'first')));
				yield* Deferred.await(reached);
				const second = yield* Effect.forkChild(Effect.result(taking(club, step, 'second')));
				const isEarly = yield* Fiber.join(second).pipe(
					Effect.as(true),
					Effect.timeoutOrElse({
						duration: '1 second',
						orElse: () => Effect.succeed(false)
					})
				);
				yield* Deferred.succeed(isOpen, undefined);
				expect((yield* Fiber.join(first))._tag).toBe('Success');
				expect((yield* Fiber.join(second))._tag).toBe('Failure');
				expect(yield* club.holdersOf(X, BOTH)).toEqual(['first']);
				console.log('>>', sort.name, sort.crew, step, { isEarly, committed });
			})
		)
	);

	const stoppedBefore = Effect.fnUntraced(function* (write: number, step: (typeof STEPS)[number]) {
		const serve = yield* clubOn(postgres, sort);
		const ending = endingBefore(write);
		const before = yield* serve({ ending });
		yield* ready(before, step);
		yield* ending.begin;
		yield* Effect.raceFirst(ending.ended, Effect.exit(taking(before, step, 'first')));
		yield* ending.rest;
		const { names } = ending;
		if (!ending.isOff()) return { names, name: 'no end', end: 'no end', holders: [] };
		yield* Effect.forkDetach(before.stop);
		const after = yield* serve();
		const end = yield* taking(after, step, 'second').pipe(
			Effect.result,
			Effect.timeout('40 seconds')
		);
		const holders = yield* after.holdersOf(X, BOTH);
		return { names, name: names.at(-1), end: end._tag, holders };
	}, Effect.scoped);

	test.each(STEPS)('a server that stops in the middle of a %s leaves one member', (step) =>
		run(
			Effect.gen(function* () {
				const { names } = yield* stoppedBefore(Number.POSITIVE_INFINITY, step);
				const writes = names.flatMap((name, index) => (WRITES.test(name) ? [index + 1] : []));
				expect(writes.length).toBeGreaterThan(3);
				const ends = yield* Effect.forEach(writes, (write) => stoppedBefore(write, step), {
					concurrency: 4
				});
				console.log(
					'>>',
					sort.name,
					sort.crew,
					step,
					JSON.stringify(ends.map(({ name, end, holders }) => [name, end, holders]))
				);
				expect(ends.filter(({ holders }) => holders.length !== 1)).toEqual([]);
			})
		)
	);
});
