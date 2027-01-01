import type * as Domain from '@alchemy.run/domain';
import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Layer from 'effect/Layer';
import * as Schedule from 'effect/Schedule';
import * as Scope from 'effect/Scope';
import * as Struct from 'effect/Struct';
import { SqlClient } from 'effect/sql/SqlClient';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { seenBy } from '#repo/core/internal';
import { oneProcessWith } from './testing/one-process.ts';
import { startPostgres, tablesIn } from './testing/postgres.ts';
import { later, openSchool, type Commits } from './testing/school.ts';

const scope = Scope.makeUnsafe();
let database: Effect.Success<typeof startPostgres>;
beforeAll(async () => {
	database = await Effect.runPromise(Effect.provideService(startPostgres, Scope.Scope, scope));
}, 120_000);
afterAll(() => Effect.runPromise(Scope.close(scope, Exit.void)));

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

const openPlace = Effect.gen(function* () {
	const { client } = yield* database.emptyDatabase;
	const context = yield* Layer.build(client);
	const kept: typeof client = Layer.succeedContext(context);
	const sql = Context.get(context, SqlClient);
	const handled = Effect.repeat(
		sql`SELECT 1 FROM alchemy_domain_objects WHERE key = 'drain-lease' LIMIT 1`,
		{ until: ({ length }) => length === 0, schedule: Schedule.spaced('20 millis') }
	);
	const serve = () => ({
		store: tablesIn(kept),
		host: oneProcessWith({}).pipe(
			Layer.provide(kept),
			Layer.orDie
		) as unknown as typeof Domain.InMemory
	});
	return { serve, handled };
});

const full = <E>(read: Effect.Effect<readonly string[], E>, count: number) =>
	Effect.repeat(read, {
		until: ({ length }) => length === count,
		schedule: Schedule.spaced('20 millis')
	});

describe.each(['memory', 'Postgres'] as const)('a list with an order of its own in %s', (kind) => {
	const opened = Effect.suspend(() =>
		kind === 'memory'
			? openSchool()
			: Effect.flatMap(database.emptyDatabase, ({ store }) => openSchool({ store }))
	);

	test('a new record stands at the end', () =>
		run(
			Effect.gen(function* () {
				const { createTasks, tasks } = yield* opened;
				const atLeast = yield* createTasks('c', 'a', 'b');
				expect(yield* tasks(atLeast)).toEqual(['c', 'a', 'b']);
			})
		));

	test('pages follow the order, and no answer names a place', () =>
		run(
			Effect.gen(function* () {
				const { ada, Tasks, createTasks, listed } = yield* opened;
				const atLeast = yield* createTasks('h', 'g', 'f', 'e', 'd', 'c', 'b', 'a', 'i', 'k', 'l');
				const whole = { ...listed(Tasks, {}), take: 5 as const };
				const first = yield* ada.TaskPage(whole, { atLeast });
				const second = yield* ada.TaskPage({ ...whole, after: first.next });
				const back = yield* ada.TaskPage({ ...whole, after: { before: second.before ?? '' } });
				const names = ({ entries }: typeof first) => entries.map(({ record }) => record.id);
				expect(names(second)).toEqual(['c', 'b', 'a', 'i', 'k']);
				expect(names(back)).toEqual(['h', 'g', 'f', 'e', 'd']);
				expect([first.next, second.before]).toEqual(['5', '5']);
				expect(first.entries[0]?.record).not.toHaveProperty('listPlace');
				const details = yield* ada.TaskDetails({ id: 'c' });
				expect(details?.record).not.toHaveProperty('listPlace');
				const last = yield* ada.TaskLastPage(Struct.omit(whole, ['after']));
				const end = yield* ada.TaskPage({ ...whole, after: last });
				expect([names(end), end.previous, end.next]).toEqual([['l'], '5', null]);
				const { commits } = yield* ada.ArchiveTask({ id: 'l' });
				const full = ada.TaskLastPage(Struct.omit(whole, ['after']), { atLeast: commits });
				expect(yield* full).toBe('5');
				for (const after of [':d', '-1', '1.5', ''])
					expect(yield* Effect.flip(ada.TaskPage({ ...whole, after }))).toMatchObject({
						_tag: 'CursorRefused'
					});
			})
		));

	test('a record that gets another parent stands at its end', () =>
		run(
			Effect.gen(function* () {
				const { ada, courses, createCourses } = yield* opened;
				yield* createCourses(['b', 'north'], ['a', 'north'], ['d', 'south'], ['c', 'south']);
				const { commits } = yield* ada.UpdateCourse({
					id: 'b',
					revision: 1,
					changes: { buildingId: 'south' }
				});
				expect(yield* courses(commits, 'north')).toEqual(['a']);
				expect(yield* courses(commits, 'south')).toEqual(['d', 'c', 'b']);
			})
		));

	test('a record goes to the top, between two others and to the end', () =>
		run(
			Effect.gen(function* () {
				const { ada, createTasks, tasks } = yield* opened;
				yield* createTasks('a', 'b', 'c', 'd');
				const moved = Effect.fn(function* (
					id: string,
					after: string | null,
					before: string | null
				) {
					const { commits } = yield* ada.ReorderTask({ id, after, before });
					return yield* tasks(commits);
				});
				expect(yield* moved('d', null, 'a')).toEqual(['d', 'a', 'b', 'c']);
				expect(yield* moved('a', 'b', 'c')).toEqual(['d', 'b', 'a', 'c']);
				expect(yield* moved('d', 'c', null)).toEqual(['b', 'a', 'c', 'd']);
			})
		));

	test('two people move into one gap at the same time, and a third record fits between them', () =>
		run(
			Effect.gen(function* () {
				const { ada, bo, createTasks, tasks } = yield* opened;
				yield* tasks(yield* createTasks('a', 'b', 'c', 'd', 'e'));
				const gap = { after: 'a', before: 'b' };
				const moves = yield* Effect.all(
					[ada.ReorderTask({ id: 'd', ...gap }), bo.ReorderTask({ id: 'e', ...gap })],
					{ concurrency: 2 }
				);
				const commits = moves.flatMap(({ commits }) => commits);
				const [first, second, ...others] = (yield* tasks(commits)).slice(1);
				expect(new Set([first, second])).toEqual(new Set(['d', 'e']));
				expect(others).toEqual(['b', 'c']);
				expect(yield* tasks([], bo)).toEqual(yield* tasks([], ada));
				const third = yield* ada.ReorderTask({
					id: 'c',
					after: first ?? '',
					before: second ?? ''
				});
				expect(yield* tasks(third.commits)).toEqual(['a', first, 'c', second, 'b']);
			})
		));

	test('a list under a parent has its own order', () =>
		run(
			Effect.gen(function* () {
				const { ada, courses, createCourses } = yield* opened;
				yield* createCourses(['a', 'north'], ['x', 'south'], ['b', 'north'], ['c', 'north']);
				const { commits } = yield* ada.ReorderCourse({ id: 'c', after: 'a', before: 'b' });
				expect(yield* courses(commits, 'north')).toEqual(['a', 'c', 'b']);
				const refused = yield* Effect.flip(
					ada.ReorderCourse({ id: 'c', after: 'x', before: null })
				);
				expect(refused).toMatchObject({ _tag: 'OrderChanged' });
			})
		));

	test('under a filter a record stands directly behind the visible one above it', () =>
		run(
			Effect.gen(function* () {
				const { ada, gil, createTasks, placed, tasks } = yield* opened;
				yield* createTasks('a', 'h', 'b', 'c');
				yield* placed('a', '1');
				yield* placed('h', '2');
				yield* placed('b', '9');
				yield* placed('c', 'c');
				const { commits } = yield* ada.UpdateTask({
					id: 'h',
					revision: 1,
					changes: { hidden: true }
				});
				expect(yield* tasks(commits, gil)).toEqual(['a', 'b', 'c']);
				const moved = yield* gil.ReorderTask({ id: 'c', after: 'a', before: 'b' });
				expect(yield* tasks(moved.commits)).toEqual(['a', 'c', 'h', 'b']);
				expect(yield* tasks([], gil)).toEqual(['a', 'c', 'b']);
			})
		));

	test('a page keeps its number when a row of another page moves or leaves', () =>
		run(
			Effect.gen(function* () {
				const { ada, Tasks, createTasks, listed } = yield* opened;
				yield* createTasks(...'abcdefghijkl');
				const second = (atLeast: Commits) =>
					Effect.map(
						ada.TaskPage({ ...listed(Tasks, {}), take: 5, after: '5' }, { atLeast }),
						({ entries }) => entries.map(({ record }) => record.id).join('')
					);
				const down = yield* ada.ReorderTask({ id: 'e', after: 'l', before: null });
				expect(yield* second(down.commits)).toBe('ghijk');
				const up = yield* ada.ReorderTask({ id: 'e', after: null, before: 'a' });
				expect(yield* second(up.commits)).toBe('fghij');
				const { commits } = yield* ada.ArchiveTask({ id: 'e' });
				expect(yield* second(commits)).toBe('ghijk');
			})
		));

	test('a cursor counts the rows that the person may see', () =>
		run(
			Effect.gen(function* () {
				const { ada, gil, Tasks, createTasks, listed } = yield* opened;
				yield* createTasks('a', 'h', 'b', 'c');
				const { commits } = yield* ada.UpdateTask({
					id: 'h',
					revision: 1,
					changes: { hidden: true }
				});
				const { entries } = yield* gil.TaskPage(
					{ ...listed(Tasks, {}), after: '1' },
					{ atLeast: commits }
				);
				expect(entries.map(({ record }) => record.id)).toEqual(['b', 'c']);
			})
		));

	test('an export has the order and tells the number of a row among the visible ones', () =>
		run(
			Effect.gen(function* () {
				const { ada, bo, createTasks } = yield* opened;
				yield* createTasks('c', 'h', 'a', 'b');
				const { commits } = yield* ada.ReorderTask({ id: 'b', after: 'c', before: 'h' });
				const { rows } = yield* bo.TaskExport(
					{
						search: '',
						filters: {},
						sort: { by: 'listPlace', descending: false },
						fields: ['name'],
						after: null
					},
					{ atLeast: commits }
				);
				expect(rows.map(({ record, place }) => [record['id'], place])).toEqual([
					['a', 3],
					['b', 1],
					['c', 0],
					['h', 2]
				]);
			})
		));

	test('an export in two parts numbers each row once, although a row moved in between', () =>
		run(
			Effect.gen(function* () {
				const { ada, Tasks, listed } = yield* opened;
				const ids = Array.from({ length: 1003 }, (_, at) => `t${String(at).padStart(4, '0')}`);
				const made = yield* Effect.forEach(ids, (id) => ada.CreateTask({ id, name: id }), {
					concurrency: 8
				});
				const { sort } = listed(Tasks, {});
				const part = (after: string | null, atLeast: Commits) =>
					ada.TaskExport({ search: '', filters: {}, sort, fields: ['name'], after }, { atLeast });
				const first = yield* part(
					null,
					made.flatMap(({ commits }) => commits)
				);
				const top = yield* ada.TaskPage({ ...listed(Tasks, {}), take: 5 });
				const before = String(top.entries[0]?.record.id);
				const id = ids.findLast((each) => each !== before) ?? '';
				const { commits } = yield* ada.ReorderTask({ id, after: null, before });
				const second = yield* part(first.next, commits);
				expect([first.rows.length, second.rows.length, second.next]).toEqual([1000, 3, null]);
				const places = [...first.rows, ...second.rows].map(({ place }) => Number(place));
				expect(places.toSorted((a, b) => a - b)).toEqual(ids.map((_, at) => at));
			})
		));

	test('a person who may not see the parent moves nothing and learns nothing about it', () =>
		run(
			Effect.gen(function* () {
				const { gil, createCourses } = yield* opened;
				yield* createCourses(['a', 'x'], ['b', 'x'], ['c', 'x'], ['z', 'y']);
				for (const [after, before] of [
					['a', 'b'],
					['a', 'z']
				] as const)
					expect(yield* Effect.flip(gil.ReorderCourse({ id: 'c', after, before }))).toMatchObject({
						_tag: 'OrderChanged'
					});
			})
		));

	test('a person who may not see the parent cannot ask for its order', () =>
		run(
			Effect.gen(function* () {
				const { ada, gil, Courses, createCourses, listed } = yield* opened;
				const atLeast = yield* createCourses(['a', 'x'], ['b', 'x']);
				const asked = {
					...listed(Courses, {}),
					sort: { by: 'listPlace', descending: false }
				} as const;
				const { entries } = yield* ada.CoursePage(asked, { atLeast });
				expect(entries.map(({ record }) => record.id)).toEqual(['a', 'b']);
				expect(yield* Effect.flip(gil.CoursePage(asked))).toMatchObject({ _tag: 'FieldUnseen' });
				expect(seenBy(Courses, { id: 'gil', name: 'Gil', role: 'guest' }).sorts).not.toContain(
					'listPlace'
				);
			})
		));

	test('a neighbour that was moved, archived, deleted or hidden meanwhile refuses the move', () =>
		run(
			Effect.gen(function* () {
				const { ada, gil, createTasks, tasks } = yield* opened;
				yield* createTasks('a', 'b', 'c', 'd', 'e');
				const refused = (client: typeof ada, after: string | null, before: string | null) =>
					Effect.map(
						Effect.flip(client.ReorderTask({ id: 'e', after, before })),
						(failure) => failure._tag
					);
				const moved = yield* ada.ReorderTask({ id: 'a', after: 'd', before: 'e' });
				expect(yield* refused(ada, 'a', 'b')).toBe('OrderChanged');
				yield* ada.ArchiveTask({ id: 'b' });
				expect(yield* refused(ada, 'b', 'c')).toBe('OrderChanged');
				const deleted = yield* ada.DeleteTask({ id: 'b' });
				expect(yield* refused(ada, null, 'b')).toBe('OrderChanged');
				const { commits } = yield* ada.UpdateTask({
					id: 'c',
					revision: 1,
					changes: { hidden: true }
				});
				expect(yield* refused(gil, 'c', 'd')).toBe('OrderChanged');
				expect(yield* refused(ada, null, null)).toBe('OrderChanged');
				expect(yield* refused(ada, 'e', 'a')).toBe('OrderChanged');
				const all = [...moved.commits, ...deleted.commits, ...commits];
				expect(yield* tasks(all)).toEqual(['c', 'd', 'a', 'e']);
			})
		));

	test('an archived record comes back to its place, and nobody moves it before', () =>
		run(
			Effect.gen(function* () {
				const { ada, createTasks, tasks } = yield* opened;
				yield* createTasks('a', 'b', 'c');
				yield* ada.ReorderTask({ id: 'c', after: 'a', before: 'b' });
				yield* ada.ArchiveTask({ id: 'c' });
				const refused = yield* Effect.flip(ada.ReorderTask({ id: 'c', after: null, before: 'a' }));
				expect(refused).toMatchObject({ _tag: 'RecordArchived' });
				const { commits } = yield* ada.RestoreTask({ id: 'c' });
				expect(yield* tasks(commits)).toEqual(['a', 'c', 'b']);
			})
		));

	test('a move keeps the revision and the time of the last change, and an open form saves', () =>
		run(
			Effect.gen(function* () {
				const { ada, bo, createTasks, listed, Tasks } = yield* opened;
				yield* createTasks('a', 'b');
				const seen = Effect.fn(function* () {
					const page = yield* ada.TaskDetails({ id: 'b' });
					const { entries } = yield* ada.TaskPage(listed(Tasks, {}));
					const row = entries.find(({ record }) => record.id === 'b');
					return [page?.record, row?.record];
				});
				const { commits: changed } = yield* later(
					ada.UpdateTask({ id: 'b', revision: 1, changes: { name: 'B' } })
				);
				yield* ada.TaskDetails({ id: 'b' }, { atLeast: changed });
				yield* ada.TaskPage(listed(Tasks, {}), { atLeast: changed });
				const before = yield* seen();
				const { commits } = yield* bo.ReorderTask({ id: 'b', after: null, before: 'a' });
				yield* ada.TaskDetails({ id: 'b' }, { atLeast: commits });
				yield* ada.TaskPage(listed(Tasks, {}), { atLeast: commits });
				expect(yield* seen()).toEqual(before);
				const saved = yield* ada.UpdateTask({ id: 'b', revision: 2, changes: { name: 'C' } });
				expect(saved.reply.record).toEqual({ id: 'b', revision: 3 });
			})
		));

	test('the history says who moved the record, and offers no way back to it', () =>
		run(
			Effect.gen(function* () {
				const { ada, bo, createTasks } = yield* opened;
				yield* createTasks('a', 'b');
				yield* ada.UpdateTask({ id: 'b', revision: 1, changes: { name: 'B' } });
				const { commits } = yield* bo.ReorderTask({ id: 'b', after: null, before: 'a' });
				const details = yield* ada.TaskDetails({ id: 'b' }, { atLeast: commits });
				expect(
					details?.history.map(({ title, person, changes, opens }) => ({
						title,
						person,
						changes: changes.length,
						opens
					}))
				).toEqual([
					{ title: 'Moved', person: 'Bo', changes: 0, opens: false },
					{ title: null, person: 'Ada', changes: 1, opens: false },
					{ title: 'Created', person: 'Ada', changes: 0, opens: true }
				]);
				expect(JSON.stringify(details)).not.toContain('place');
			})
		));

	test('a person without the right to change moves nothing', () =>
		run(
			Effect.gen(function* () {
				const { pia, createTasks, tasks } = yield* opened;
				const atLeast = yield* createTasks('a', 'b');
				const refused = yield* Effect.flip(pia.ReorderTask({ id: 'b', after: null, before: 'a' }));
				expect(refused).toMatchObject({ _tag: 'NotAllowed' });
				expect(yield* tasks(atLeast, pia)).toEqual(['a', 'b']);
			})
		));

	test('the history tells nobody whether a hidden record stood beside the moved one', () =>
		run(
			Effect.gen(function* () {
				const { ada, gil, createTasks } = yield* opened;
				yield* createTasks('a', 'h', 'b', 'c');
				const historyOf = Effect.fn(function* (id: string, after: string, before: string | null) {
					const { commits } = yield* gil.ReorderTask({ id, after, before });
					const details = yield* gil.TaskDetails({ id }, { atLeast: commits });
					return details?.history.map(({ title }) => title);
				});
				yield* ada.UpdateTask({ id: 'h', revision: 1, changes: { hidden: true } });
				const alone = yield* historyOf('c', 'b', null);
				const besideHidden = yield* historyOf('b', 'a', 'c');
				expect(alone).toEqual(besideHidden);
			})
		));

	test('a record moves although its reference no longer fits', () =>
		run(
			Effect.gen(function* () {
				const { ada, courses, createCourses } = yield* opened;
				yield* createCourses(['a', 'x'], ['b', 'x']);
				yield* ada.UpdateBuilding({ id: 'x', revision: 1, changes: { name: 'closed' } });
				const late = { id: 'c', name: 'c', buildingId: 'x' };
				expect(yield* Effect.flip(ada.CreateCourse(late))).toMatchObject({
					_tag: 'ReferenceRefused'
				});
				const { commits } = yield* ada.ReorderCourse({ id: 'b', after: null, before: 'a' });
				expect(yield* courses(commits, 'x')).toEqual(['b', 'a']);
			})
		));

	test('a gap that is full says so and moves nothing', () =>
		run(
			Effect.gen(function* () {
				const { ada, createTasks, tasks, placed } = yield* opened;
				yield* createTasks('a', 'b', 'c');
				const long = '1'.repeat(255);
				yield* placed('a', `${long}1`);
				const commits = yield* placed('b', `${long}2`);
				expect(yield* tasks(commits)).toEqual(['c', 'a', 'b']);
				const refused = yield* Effect.flip(ada.ReorderTask({ id: 'c', after: 'a', before: 'b' }));
				expect(refused).toMatchObject({ _tag: 'GapFull' });
				expect(yield* tasks([])).toEqual(['c', 'a', 'b']);
			})
		));

	test('a gap that is full takes a record once both neighbours were moved', () =>
		run(
			Effect.gen(function* () {
				const { ada, createTasks, tasks, placed } = yield* opened;
				yield* createTasks('a', 'b', 'c', 'd', 'e');
				yield* placed('c', `1${'z'.repeat(255)}`);
				yield* placed('d', '2');
				const commits = yield* placed('e', '21');
				yield* tasks(commits);
				const move = (id: string, after: string | null, before: string | null) =>
					ada.ReorderTask({ id, after, before });
				expect(yield* Effect.flip(move('a', 'c', 'd'))).toMatchObject({ _tag: 'GapFull' });
				yield* tasks((yield* move('d', null, 'a')).commits);
				expect(yield* Effect.flip(move('a', 'c', 'e'))).toMatchObject({ _tag: 'GapFull' });
				yield* tasks((yield* move('c', null, 'd')).commits);
				const { commits: last } = yield* move('a', 'b', 'e');
				expect(yield* tasks(last)).toEqual(['c', 'd', 'b', 'a', 'e']);
			})
		));
});

test('records from before the order stand as they were created and can be moved at once', () =>
	run(
		Effect.gen(function* () {
			const { serve, handled } = yield* openPlace;
			yield* Effect.scoped(
				Effect.gen(function* () {
					const { ada, createTasks, tasks } = yield* openSchool({ ...serve(), isOrdered: false });
					yield* createTasks('c', 'a', 'd');
					const { commits } = yield* later(
						ada.UpdateTask({ id: 'c', revision: 1, changes: { name: 'C' } })
					);
					yield* tasks(commits);
					yield* handled;
				})
			);
			const { ada, createTasks, tasks } = yield* openSchool({ ...serve(), version: 1 });
			expect(yield* full(tasks([]), 3)).toEqual(['c', 'a', 'd']);
			const { commits } = yield* ada.ReorderTask({ id: 'd', after: 'c', before: 'a' });
			const made = yield* createTasks('b');
			expect(yield* tasks([...commits, ...made])).toEqual(['c', 'd', 'a', 'b']);
		})
	));

test.each([
	{ from: null, to: 'buildingId' },
	{ from: 'buildingId', to: null }
] as const)('an order within $from that becomes one within $to takes moves', ({ from, to }) =>
	run(
		Effect.gen(function* () {
			const { serve, handled } = yield* openPlace;
			yield* Effect.scoped(
				Effect.gen(function* () {
					const { ada, createCourses, courses } = yield* openSchool({ ...serve(), within: from });
					yield* createCourses(['a', 'x'], ['b', 'y'], ['c', 'y']);
					const { commits } = yield* ada.UpdateCourse({
						id: 'a',
						revision: 1,
						changes: { buildingId: 'y' }
					});
					yield* courses(commits, 'y');
					yield* handled;
				})
			);
			const { ada, Courses, listed } = yield* openSchool({ ...serve(), within: to, version: 1 });
			const inOrder = (atLeast: Commits) =>
				Effect.map(
					ada.CoursePage(
						{ ...listed(Courses, {}), sort: { by: 'listPlace', descending: false } },
						{ atLeast }
					),
					({ entries }) => entries.map(({ record }) => String(record.id))
				);
			const [first = '', second = '', third = ''] = yield* full(inOrder([]), 3);
			expect([first, second, third]).toEqual(to === null ? ['a', 'b', 'c'] : ['b', 'c', 'a']);
			const last = yield* ada.ReorderCourse({ id: second, after: third, before: null });
			expect(yield* inOrder(last.commits)).toEqual([first, third, second]);
			const back = yield* ada.ReorderCourse({ id: second, after: first, before: third });
			expect(yield* inOrder(back.commits)).toEqual([first, second, third]);
		})
	)
);
