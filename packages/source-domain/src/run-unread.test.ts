import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Schedule from 'effect/Schedule';
import * as Scope from 'effect/Scope';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { startPostgres } from './testing/postgres.ts';
import { openReleases } from './testing/releases.ts';

const scope = Scope.makeUnsafe();
let postgres: Effect.Success<typeof startPostgres>;
beforeAll(async () => {
	postgres = await Effect.runPromise(Effect.provideService(startPostgres, Scope.Scope, scope));
}, 120_000);
afterAll(() => Effect.runPromise(Scope.close(scope, Exit.void)));

const ITEM = { note: '', pieces: 1, tags: [], kind: 'small', place: null, lines: [] } as const;

test.concurrent.each([
	['a choice that the release took away', { lacks: 'small' }],
	['a choice that it took away with a new table', { lacks: 'small', version: 1 }],
	['a new field without a first value', { adds: 'level', version: 1 }]
] as const)(
	'a run ends and names each record with %s',
	(_, release) =>
		Effect.runPromise(
			Effect.scoped(
				Effect.gen(function* () {
					const serve = yield* openReleases(postgres);
					const first = yield* serve();
					for (const id of ['old', 'older']) yield* first.made({ ...ITEM, id, name: id });
					yield* first.stop;
					const { ada, made, ended, told } = yield* serve(release);
					const level = 'adds' in release ? { level: 1 } : {};
					yield* made({ ...ITEM, ...level, id: 'new', name: 'new', kind: 'big' });
					yield* ada.CallItemOnMany({
						id: 'spring',
						chosen: { ids: ['old', 'new', 'older', 'nobody'] },
						name: 'Called'
					});
					expect(yield* ended('spring')).toMatchObject({
						stands: { how: 'done' },
						done: 1,
						leftOut: [
							{
								outcome: 'failed',
								count: 2,
								records: [
									{ id: 'old', title: null },
									{ id: 'older', title: null }
								]
							},
							{ outcome: 'gone', count: 1, records: [] }
						]
					});
					const named = ada.ItemDetails({ id: 'new' }).pipe(
						Effect.map((found) => found?.record.name),
						Effect.repeat({
							until: (name) => name === 'Called',
							schedule: Schedule.spaced('50 millis')
						}),
						Effect.timeout('10 seconds')
					);
					expect(yield* named).toBe('Called');
					expect(told.join('\n')).toContain(
						'The record old of Items cannot be read with this schema'
					);
				})
			)
		),
	60_000
);

test(
	'a run of a person who sees a part of the records says nothing about an unreadable one',
	() =>
		Effect.runPromise(
			Effect.scoped(
				Effect.gen(function* () {
					const serve = yield* openReleases(postgres);
					const first = yield* serve();
					yield* first.made({ ...ITEM, id: 'old', name: 'old' });
					yield* first.stop;
					const { clientOf, made, ended } = yield* serve({ lacks: 'small', version: 1 });
					yield* made({ ...ITEM, id: 'new', name: 'new', kind: 'big' });
					const guest = yield* clientOf('gil');
					yield* guest.CallItemOnMany({
						id: 'summer',
						chosen: { ids: ['old', 'new', 'nobody'] },
						name: 'Called'
					});
					expect(yield* ended('summer', guest)).toMatchObject({
						stands: { how: 'done' },
						done: 1,
						leftOut: [{ outcome: 'gone', count: 2, records: [] }]
					});
				})
			)
		),
	60_000
);
