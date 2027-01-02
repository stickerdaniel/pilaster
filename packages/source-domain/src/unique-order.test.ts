import * as Deferred from 'effect/Deferred';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Fiber from 'effect/Fiber';
import * as Scope from 'effect/Scope';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { endingBefore } from './testing/ending.ts';
import { clubOn, SORTS, TOGETHER, withCrew } from './testing/members.ts';
import { startPostgres } from './testing/postgres.ts';

const databases = Scope.makeUnsafe();
let postgres: Effect.Success<typeof startPostgres>;
beforeAll(async () => {
	postgres = await Effect.runPromise(Effect.provideService(startPostgres, Scope.Scope, databases));
}, 120_000);
afterAll(() => Effect.runPromise(Scope.close(databases, Exit.void)));

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

const X = 'x@club.test';
const BOTH = ['first', 'second'];
const STEPS = ['create', 'rename'] as const;
const OF_THE_RECORDS = /\.(Crew|Member|Visitor|PilasterTaken)Aggregate\//;

describe.concurrent.each([...SORTS, ...TOGETHER])('a unique email, $label', (sort) => {
	const { crewThere, holding } = withCrew(sort);
	const isPart = sort.unique !== undefined;
	const taking = (
		{ ada }: Parameters<typeof crewThere>[0],
		step: (typeof STEPS)[number],
		id: string
	): Effect.Effect<unknown, unknown> =>
		step === 'create'
			? ada.CreateMember({ id, name: id, ...holding(X) })
			: ada.UpdateMember({ id, revision: 1, changes: isPart ? { email: X } : holding(X) });
	const ready = Effect.fnUntraced(function* (
		club: Parameters<typeof crewThere>[0],
		step: (typeof STEPS)[number]
	) {
		yield* crewThere(club);
		if (step === 'rename')
			for (const id of BOTH)
				yield* club.ada.CreateMember({
					id,
					name: id,
					...(isPart && holding('')),
					email: `${id}@old.test`
				});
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
							return committed === (sort.crew && !(isPart && step === 'rename') ? 2 : 1)
								? Effect.andThen(Deferred.succeed(reached, undefined), Deferred.await(isOpen))
								: Effect.void;
						})
				});
				yield* ready(club, step);
				committed = 0;
				const first = yield* Effect.forkChild(Effect.result(taking(club, step, 'first')));
				yield* Deferred.await(reached);
				const second = yield* Effect.result(taking(club, step, 'second'));
				yield* Deferred.succeed(isOpen, undefined);
				expect(second._tag).toBe('Failure');
				expect((yield* Fiber.join(first))._tag).toBe('Success');
				expect(yield* club.holdersOf(X, BOTH)).toEqual(['first']);
			})
		)
	);

	const stoppedBefore = Effect.fnUntraced(function* (write: number, step: (typeof STEPS)[number]) {
		const serve = yield* clubOn(postgres, sort);
		const ending = endingBefore(write, [], (name) => OF_THE_RECORDS.test(name));
		const before = yield* serve({ ending });
		yield* ready(before, step);
		yield* ending.begin;
		yield* Effect.raceFirst(ending.ended, Effect.exit(taking(before, step, 'first')));
		yield* ending.rest;
		const { names } = ending;
		if (!ending.isOff()) return { names, holders: null };
		yield* Effect.forkDetach(before.stop);
		const after = yield* serve();
		const { _tag: end } = yield* Effect.result(taking(after, step, 'second'));
		const again = { name: 'Again' };
		if (step === 'create') yield* Effect.exit(after.ada.CreateMember({ id: 'first', ...again }));
		else yield* Effect.exit(after.ada.UpdateMember({ id: 'first', revision: 1, changes: again }));
		return { names, name: names.at(-1), end, holders: yield* after.holdersOf(X, BOTH) };
	}, Effect.scoped);

	test.each(STEPS)(
		'a server that stops in the middle of a %s leaves one member',
		{ timeout: 180_000 },
		(step) =>
			run(
				Effect.gen(function* () {
					const { names } = yield* stoppedBefore(Number.POSITIVE_INFINITY, step);
					const ends = yield* Effect.forEach(names, (_, index) => stoppedBefore(index + 1, step), {
						concurrency: 4
					});
					const stopped = ends.filter(({ holders }) => holders !== null);
					expect(stopped.length).toBeGreaterThan(5);
					expect(stopped.filter(({ holders }) => holders?.length !== 1)).toEqual([]);
				})
			)
	);
});
