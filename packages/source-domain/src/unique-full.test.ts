import * as Clock from 'effect/Clock';
import * as Deferred from 'effect/Deferred';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Layer from 'effect/Layer';
import * as Logger from 'effect/Logger';
import * as Schedule from 'effect/Schedule';
import * as Scope from 'effect/Scope';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { RecordStore } from './store.ts';
import { PilasterTaken, PilasterValueTaken } from './taken.ts';
import { endingBefore } from './testing/ending.ts';
import { writingTo } from './testing/log.ts';
import { clubOn, refusedOnceFull, reported, SORTS, type Jump } from './testing/members.ts';
import { startPostgres } from './testing/postgres.ts';
import { makeTime } from './testing/time.ts';

const databases = Scope.makeUnsafe();
let postgres: Effect.Success<typeof startPostgres>;
beforeAll(async () => {
	postgres = await Effect.runPromise(Effect.provideService(startPostgres, Scope.Scope, databases));
}, 120_000);
afterAll(() => Effect.runPromise(Scope.close(databases, Exit.void)));

const X = 'x@club.test';
const next = { id: 'next', name: 'Next', email: X };
const FILLING = expect.objectContaining({ _tag: 'RecordTaken', id: '', reason: 'filling' });
const taken = expect.objectContaining({ _tag: 'RecordTaken', field: 'email', id: 'old' });

const timed = <A, E>(scenario: (jump: Jump) => Effect.Effect<A, E, Scope.Scope>) =>
	Effect.gen(function* () {
		const time = yield* makeTime;
		return yield* Effect.provideService(scenario(time.jump), Clock.Clock, time.clock);
	}).pipe(Effect.scoped, Effect.runPromise);

const rowsHeld = (isOpen: Deferred.Deferred<void>) => (store: Layer.Layer<RecordStore, unknown>) =>
	Layer.effect(
		RecordStore,
		Effect.map(RecordStore, (held) =>
			RecordStore.of({
				...held,
				table: (shape) =>
					Effect.map(held.table(shape), (table) => ({
						...table,
						write: (writes) => Effect.andThen(Deferred.await(isOpen), table.write(writes))
					}))
			})
		)
	).pipe(Layer.provide(store));

describe.concurrent.each(SORTS.filter(({ crew }) => crew === null))(
	'a table that fills again, $label',
	(sort) => {
		const filledBefore = Effect.fnUntraced(function* () {
			const serve = yield* clubOn(postgres, sort);
			const before = yield* serve({ isUnique: false });
			const { commits } = yield* before.ada.CreateMember({ ...next, id: 'old' });
			yield* before.ada.MemberCount({ search: '', filters: {} }, { atLeast: commits });
			yield* before.stop;
			return serve;
		});

		test.each([
			['a higher version', {}],
			['a higher version and a new name', { listName: 'People' }]
		])('with %s, a value whose row comes after the report stays with its member', (_, renamed) =>
			timed((jump) =>
				Effect.gen(function* () {
					const serve = yield* filledBefore();
					const isOpen = yield* Deferred.make<void>();
					const club = yield* serve({
						...renamed,
						version: 1,
						isEarly: true,
						storeOver: rowsHeld(isOpen)
					});
					yield* reported(club);
					expect(yield* Effect.flip(club.ada.CreateMember(next))).toEqual(FILLING);
					yield* Deferred.succeed(isOpen, undefined);
					yield* jump('91 seconds');
					expect(yield* refusedOnceFull(club, next)).toEqual(taken);
				})
			)
		);

		test('a server that stops before the last rows leaves the value with its member', () =>
			timed((jump) =>
				Effect.gen(function* () {
					const serve = yield* filledBefore();
					const ending = endingBefore(1);
					const never = yield* Deferred.make<void>();
					const before = yield* serve({
						version: 1,
						isEarly: true,
						ending,
						storeOver: rowsHeld(never)
					});
					yield* reported(before);
					yield* ending.begin;
					yield* Effect.raceFirst(
						ending.ended,
						Effect.exit(before.ada.CreateCrew({ id: 'red', name: 'Red' }))
					);
					expect(ending.isOff()).toBe(true);
					yield* Effect.forkDetach(before.stop);

					const after = yield* serve({ version: 1, isEarly: true });
					yield* reported(after);
					expect(yield* Effect.flip(after.ada.CreateMember(next))).toEqual(FILLING);
					yield* jump('50 seconds');
					yield* after.ada.MemberCount({ search: '', filters: {} }).pipe(
						Effect.repeat({
							until: (count) => count === 1,
							schedule: Schedule.spaced('20 millis')
						})
					);
					expect(yield* Effect.flip(after.ada.CreateMember(next))).toEqual(FILLING);
					yield* jump('41 seconds');
					expect(yield* refusedOnceFull(after, next)).toEqual(taken);
					expect(yield* after.holdersOf(X, ['old', 'next'])).toEqual(['old']);
				})
			));

		test('a server takes the word of another one that saw the table full', () =>
			timed(() =>
				Effect.gen(function* () {
					const serve = yield* filledBefore();
					const first = yield* serve({ version: 1, isEarly: true });
					expect(yield* Effect.flip(first.ada.CreateMember(next))).toEqual(FILLING);
					yield* first.stop;
					const second = yield* serve({ version: 1, isEarly: true });
					expect(yield* Effect.flip(second.ada.CreateMember(next))).toEqual(FILLING);
					const seen = new PilasterValueTaken({ by: [], revision: 0, until: 1 });
					yield* second.here(
						Effect.flatMap(PilasterTaken, (marks) =>
							marks.import(`${sort.name}s.1`, [seen], { commandId: 'other', expectedVersion: 1 })
						)
					);
					expect(yield* refusedOnceFull(second, next)).toEqual(taken);
				})
			));

		test('the full table of a version counts for no higher one', () =>
			timed((jump) =>
				Effect.gen(function* () {
					const serve = yield* filledBefore();
					const before = yield* serve({ version: 1, isEarly: true });
					yield* reported(before);
					expect(yield* refusedOnceFull(before, next, jump('91 seconds'))).toEqual(taken);
					yield* before.stop;
					const isOpen = yield* Deferred.make<void>();
					const after = yield* serve({ version: 2, isEarly: true, storeOver: rowsHeld(isOpen) });
					yield* reported(after);
					expect(yield* Effect.flip(after.ada.CreateMember(next))).toEqual(FILLING);
				})
			));

		test('a table that a higher version left unfinished frees no value, until version goes above it', () =>
			timed((jump) =>
				Effect.gen(function* () {
					const serve = yield* filledBefore();
					const first = yield* serve({
						version: 1,
						isEarly: true,
						hold: (_, method) => (method === 'bfPush' ? Effect.never : Effect.void)
					});
					expect(yield* Effect.flip(first.ada.CreateMember(next))).toEqual(FILLING);
					yield* first.stop;
					const higher = yield* serve({ version: 2, isEarly: true });
					yield* reported(higher);
					expect(yield* refusedOnceFull(higher, next, jump('91 seconds'))).toEqual(taken);
					yield* higher.stop;
					const lines: string[] = [];
					const back = yield* serve({ version: 1, isEarly: true }).pipe(
						Effect.provide(Logger.layer([writingTo(lines)]))
					);
					yield* reported(back);
					expect(yield* Effect.flip(back.ada.CreateMember(next))).toEqual(FILLING);
					yield* jump('1 hour');
					yield* Effect.flip(back.ada.CreateMember(next)).pipe(
						Effect.tap((end) => Effect.sync(() => expect(end).toEqual(FILLING))),
						Effect.repeat({ times: 20, schedule: Schedule.spaced('50 millis') })
					);
					expect(lines.join('\n')).toContain(
						`the table ${sort.name}s.1 was full, so it stays without some records. Raise version of ${sort.name}s above the number of that release.`
					);
					yield* back.stop;

					const raised = yield* serve({ version: 3, isEarly: true });
					yield* reported(raised);
					expect(yield* refusedOnceFull(raised, next, jump('91 seconds'))).toEqual(taken);
					yield* raised.ada.CreateMember({ ...next, email: 'free@club.test' });
				})
			));
	}
);
