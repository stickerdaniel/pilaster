import * as Effect from 'effect/Effect';
import * as Schedule from 'effect/Schedule';
import { expect, test } from 'vitest';
import { askedOf, rowOf } from '../testing/files.ts';
import { EMPTY, makeBucket, openTools, requested } from '../testing/tools.ts';

test('an import takes no file from a row, and a record that it changes keeps its own', () =>
	Effect.runPromise(
		Effect.scoped(
			Effect.gen(function* () {
				const { ada } = yield* openTools({ files: makeBucket().store });
				const bring = Effect.fn(function* (
					id: string,
					existing: 'leaveOut' | 'change',
					rows: ReadonlyArray<ReturnType<typeof rowOf>>
				) {
					const columns = ['Name', 'Manual'];
					const about = { file: 'tools.csv', columns, rows: rows.length, parts: 1, existing };
					yield* ada.ToolImport({ id, ...about });
					yield* ada.PilasterImportRows({ id, part: 0, rows });
					return yield* ada.PilasterRunAnswer({ id }).pipe(
						Effect.repeat({
							until: ({ stands }) => stands._tag === 'Ended',
							schedule: Schedule.spaced('20 millis')
						}),
						Effect.timeout('20 seconds')
					);
				});

				const manual = yield* requested(ada, 'drill');
				const { commits: atLeast } = yield* ada.CreateTool({ id: 'drill', ...EMPTY, manual });
				const drill = yield* ada.ToolDetails({ id: 'drill' }, { atLeast });
				const rows = [
					rowOf(1, { name: 'Saw', manual }),
					rowOf(2, { name: 'File', manual: manual.name }),
					rowOf(3, { name: 'Plane' })
				];

				const checked = yield* ada.PilasterImportCheck({
					of: 'Tools',
					rows: rows.map(({ line, values }) => askedOf(line, values))
				});
				expect(checked.map(({ refusals }) => refusals.map(({ fields }) => fields))).toEqual([
					[['manual']],
					[['manual']],
					[]
				]);
				expect(yield* bring('import-new', 'leaveOut', rows)).toMatchObject({ done: 1 });
				expect((yield* ada.ToolDetails({ id: 'f1-3' }))?.record.manual).toBeNull();

				const revision = drill?.record.revision ?? null;
				const renamed = rowOf(1, { name: 'Drill 2' }, { id: 'drill', revision, met: ['drill'] });
				expect(yield* bring('import-old', 'change', [renamed])).toMatchObject({ done: 1 });
				expect((yield* ada.ToolDetails({ id: 'drill' }))?.record).toMatchObject({
					name: 'Drill 2',
					manual
				});
			})
		)
	));
