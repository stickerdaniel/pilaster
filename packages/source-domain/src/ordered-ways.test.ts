import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Scope from 'effect/Scope';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { databaseForgettingRuns, eventually, held } from './testing/erasing.ts';
import { askedOf, rowOf } from './testing/files.ts';
import { startPostgres } from './testing/postgres.ts';
import { later, openSchool } from './testing/school.ts';

const scope = Scope.makeUnsafe();
let postgres: Effect.Success<typeof startPostgres>;
beforeAll(async () => {
	postgres = await Effect.runPromise(Effect.provideService(startPostgres, Scope.Scope, scope));
}, 120_000);
afterAll(() => Effect.runPromise(Scope.close(scope, Exit.void)));

const schoolOf = databaseForgettingRuns(openSchool);
const LONG = 60_000;
const run = <A, E>(
	scenario: (
		database: Effect.Success<ReturnType<typeof schoolOf>>
	) => Effect.Effect<A, E, Scope.Scope>
) =>
	Effect.runPromise(
		Effect.scoped(
			Effect.flatMap(
				Effect.suspend(() => schoolOf(postgres)),
				scenario
			)
		)
	);

test(
	'a record from a file and one from a script stand at the end',
	() =>
		run((database) =>
			Effect.gen(function* () {
				const { ada, here, TaskRecord, createTasks, listed, Tasks } = yield* database.serve();
				yield* createTasks('a', 'b');
				yield* ada.ReorderTask({ id: 'b', after: null, before: 'a' });
				const values = { name: 'from a file', hidden: false };
				yield* ada.PilasterImportCheck({ of: 'Tasks', rows: [askedOf(1, values)] });
				yield* ada.TaskImport({
					id: 'import-tasks',
					file: 'tasks.csv',
					columns: ['Name'],
					rows: 1,
					parts: 1,
					existing: 'leaveOut'
				});
				yield* ada.PilasterImportRows({ id: 'import-tasks', part: 0, rows: [rowOf(1, values)] });
				const names = Effect.map(ada.TaskPage(listed(Tasks, {})), ({ entries }) =>
					entries.map(({ record }) => record.name)
				);
				yield* eventually(names, (all) => all.length === 3);
				yield* later(
					here(
						Effect.gen(function* () {
							const records = yield* TaskRecord;
							const record = {
								id: 'script',
								name: 'from a script',
								hidden: false,
								revision: 1,
								archived: false
							};
							const by = { id: 'ada', name: 'Ada' };
							yield* records.import('script', [new TaskRecord.Created({ record, by })], {
								commandId: 'script'
							});
						})
					)
				);
				yield* eventually(names, (all) => all.length === 4);
				expect(yield* names).toEqual(['b', 'a', 'from a file', 'from a script']);
			})
		),
	LONG
);

test(
	'a run on many takes moved records, and they come back to their places',
	() =>
		run((database) =>
			Effect.gen(function* () {
				const { ada, createTasks, tasks } = yield* database.serve();
				yield* createTasks('a', 'b', 'c', 'd');
				const first = yield* ada.ReorderTask({ id: 'd', after: null, before: 'a' });
				const second = yield* ada.ReorderTask({ id: 'c', after: 'd', before: 'a' });
				const moved = [...first.commits, ...second.commits];
				expect(yield* tasks(moved)).toEqual(['d', 'c', 'a', 'b']);
				const chosen = { ids: ['c', 'd', 'b'] };
				yield* ada.ArchiveTaskOnMany({ id: 'away', chosen });
				yield* eventually(tasks([]), (all) => all.length === 1);
				expect(yield* tasks([])).toEqual(['a']);
				yield* ada.RestoreTaskOnMany({ id: 'back', chosen });
				yield* eventually(tasks([]), (all) => all.length === 4);
				expect(yield* tasks([])).toEqual(['d', 'c', 'a', 'b']);
			})
		),
	LONG
);

test(
	'the deletion of a moved record leaves none of its values in the database',
	() =>
		run((database) =>
			Effect.gen(function* () {
				const { ada, tasks } = yield* database.serve();
				const secret = 'Zanzibar';
				yield* ada.CreateTask({ id: 'a', name: 'a' });
				yield* later(ada.CreateTask({ id: 'b', name: secret }));
				const { commits } = yield* ada.ReorderTask({ id: 'b', after: null, before: 'a' });
				expect(yield* tasks(commits)).toEqual(['b', 'a']);
				const held = database.placesOf(secret);
				expect(yield* held).not.toEqual([]);
				yield* ada.ArchiveTask({ id: 'b' });
				const { commits: gone } = yield* ada.DeleteTask({ id: 'b' });
				expect(yield* tasks(gone)).toEqual(['a']);
				expect(yield* eventually(held, (places) => places.length === 0, '30 seconds')).toEqual([]);
			})
		),
	LONG
);

test(
	'the deletion of a record with an order under its parent ends as well',
	() =>
		run((database) =>
			Effect.gen(function* () {
				const { ada, courses, createCourses } = yield* database.serve();
				const secret = 'Zanzibar';
				yield* createCourses(['a', 'x'], ['b', 'x']);
				yield* ada.UpdateCourse({ id: 'b', revision: 1, changes: { name: secret } });
				const { commits } = yield* ada.ReorderCourse({ id: 'b', after: null, before: 'a' });
				expect(yield* courses(commits, 'x')).toEqual(['b', 'a']);
				const held = database.placesOf(secret);
				expect(yield* held).not.toEqual([]);
				yield* ada.ArchiveCourse({ id: 'b' });
				yield* ada.DeleteCourse({ id: 'b' });
				expect(yield* eventually(held, (places) => places.length === 0, '10 seconds')).toEqual([]);
				expect(yield* courses([], 'x')).toEqual(['a']);
			})
		),
	LONG
);

test(
	'a move of a record that the table lacks tells no wrong time of its last change',
	() =>
		run((database) =>
			Effect.gen(function* () {
				const nextLook = yield* held;
				const looks = yield* held;
				let areHeld = false;
				const { ada, createTasks, tasks, listed, Tasks } = yield* database.serve({
					before: (step, aggregate) =>
						step === 'look' && aggregate === 'Task' && areHeld
							? Effect.andThen(nextLook.open, looks.wait)
							: Effect.void
				});
				yield* tasks(yield* createTasks('a', 'b'));
				const { commits: changed } = yield* later(
					ada.UpdateTask({ id: 'b', revision: 1, changes: { name: 'B' } })
				);
				yield* tasks(changed);
				const before = yield* ada.TaskDetails({ id: 'b' });
				areHeld = true;
				yield* nextLook.wait;
				yield* database.sql`DELETE FROM "Tasks" WHERE id = 'b'`;
				const { commits: atLeast } = yield* later(
					ada.ReorderTask({ id: 'b', after: null, before: 'a' })
				);
				const page = Effect.map(ada.TaskPage(listed(Tasks, {}), { atLeast }), ({ entries }) =>
					entries.map(({ record }) => record)
				);
				const moved = yield* page;
				expect(moved.map(({ id }) => id)).toEqual(['b', 'a']);
				expect(moved[0]).not.toHaveProperty('changedAt');
				const after = yield* ada.TaskDetails({ id: 'b' }, { atLeast });
				expect(after?.record.changedAt).toBe(before?.record.changedAt);
				yield* looks.open;
				const [mended] = yield* eventually(page, ([first]) => first?.changedAt !== undefined);
				expect(mended).toMatchObject({ id: 'b', changedAt: before?.record.changedAt });
			})
		),
	LONG
);
