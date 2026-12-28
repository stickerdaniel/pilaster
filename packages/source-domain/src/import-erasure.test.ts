import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Layer from 'effect/Layer';
import * as Scope from 'effect/Scope';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { PRODUCT_NAME } from '#repo/core/internal';
import { layerPostgres } from './postgres.ts';
import { openPlaces } from './testing/erasing.ts';
import { askedOf, openFiles, rowOf, type Row } from './testing/files.ts';
import { layerOneProcess } from './testing/one-process.ts';
import { startPostgres } from './testing/postgres.ts';

const LINES = `${PRODUCT_NAME}_run_lines`;

const scope = Scope.makeUnsafe();
let postgres: Effect.Success<typeof startPostgres>;
beforeAll(async () => {
	postgres = await Effect.runPromise(Effect.provideService(startPostgres, Scope.Scope, scope));
}, 120_000);
afterAll(() => Effect.runPromise(Scope.close(scope, Exit.void)));

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

const open = Effect.gen(function* () {
	const database = yield* openPlaces(postgres);
	const files = yield* openFiles({
		store: layerPostgres(database.database),
		host: layerOneProcess.pipe(Layer.provide(database.database), Layer.orDie)
	});
	const { ada, settled } = files;
	const seen = (id: string) => Effect.orDie(ada.ProductDetails({ id }));
	const add = Effect.fnUntraced(function* (id: string, values: Partial<Row['values']> = {}) {
		yield* ada.CreateProduct({ id, name: id, sku: id, price: 1, ...values });
		yield* settled(Effect.orDie(files.listed()), (records) =>
			records.some((record) => record.id === id)
		);
	});
	const remove = (id: string) =>
		Effect.andThen(ada.ArchiveProduct({ id }), ada.DeleteProduct({ id }));
	const deletionOf = (id: string) => Effect.map(seen(id), (found) => found?.deletion?.state);
	const isGone = (id: string) => settled(deletionOf(id), (state) => state === 'finished');
	return { ...database, ...files, add, remove, deletionOf, isGone };
});

const change = (line: number, id: string, text: string) =>
	rowOf(line, { name: text }, { id, revision: 1, met: [id], cells: [text] });

test('after the end a good value stands in its record alone, a bad one in the lines alone, and after 7 days no line is left', () =>
	run(
		Effect.gen(function* () {
			const { bring, placesOf, time, settled, rows, sql } = yield* open;
			yield* bring('import-spring', [
				[
					rowOf(1, { name: 'Zanzibar', sku: 'Z-1', price: 1 }),
					rowOf(2, { name: 'Timbuktu', sku: 'T-1', price: -1 }),
					rowOf(3, {}, { cells: ['Samarkand'], reason: 'Price: Enter a valid price.' })
				]
			]);
			const good = yield* placesOf('Zanzibar');
			expect(good.length).toBeGreaterThan(0);
			expect(
				good.filter((place) => !/^Files\.Product\w+\/f1-1 |^table Products$/u.test(place))
			).toEqual([]);
			for (const bad of ['Timbuktu', 'Samarkand'])
				expect(yield* placesOf(bad)).toEqual([`table ${LINES}`]);
			expect((yield* placesOf('products.csv')).length).toBeGreaterThan(0);
			yield* time.jump('7 days');
			yield* settled(rows.leftOut('import-spring'), (lines) => lines.length === 0);
			yield* settled(placesOf('products.csv'), (places) => places.length === 0);
			for (const bad of ['Timbuktu', 'Samarkand', 'SKU']) expect(yield* placesOf(bad)).toEqual([]);
			expect(yield* sql`SELECT 1 FROM ${sql(LINES)}`).toEqual([]);
		})
	));

test('an import that a person stops before the server took its part leaves no value of it', () =>
	run(
		Effect.gen(function* () {
			const { ada, directory, start, ended, settled, placesOf } = yield* open;
			directory.isAway = true;
			yield* start('import-spring', 2);
			const rows = [rowOf(1, { name: 'Zanzibar', sku: 'M-1', price: 1 })];
			yield* ada.PilasterImportRows({ id: 'import-spring', part: 0, rows });
			expect((yield* placesOf('Zanzibar')).length).toBeGreaterThan(0);
			yield* ada.PilasterCancelRun({ id: 'import-spring' });
			expect(yield* ended('import-spring')).toMatchObject({ stands: { how: 'canceled' }, done: 0 });
			yield* settled(placesOf('Zanzibar'), (places) => places.length === 0);
		})
	));

test('a deleted record leaves the line that it refused and each line that met it, and their outcomes stay', () =>
	run(
		Effect.gen(function* () {
			const { ada, add, bring, placesOf, remove, isGone, rows } = yield* open;
			yield* add('changed');
			yield* add('by-hand', { sku: 'M-1' });
			yield* add('twin-1', { sku: 'M-2' });
			yield* add('twin-2', { sku: 'M-2' });
			yield* ada.UpdateProduct({ id: 'changed', revision: 1, changes: { name: 'Meanwhile' } });
			yield* bring(
				'import-spring',
				[
					[
						change(1, 'changed', 'Zanzibar'),
						rowOf(2, { name: 'Timbuktu', sku: 'M-1', price: 1 }),
						rowOf(3, { name: 'Samarkand', sku: 'M-2', price: 1 })
					]
				],
				{ existing: 'change' }
			);
			expect((yield* rows.leftOut('import-spring')).map(({ settled }) => settled?.outcome)).toEqual(
				['refused', 'notNow', 'refused']
			);
			for (const [id, value] of [
				['changed', 'Zanzibar'],
				['by-hand', 'Timbuktu'],
				['twin-2', 'Samarkand']
			] as const) {
				expect(yield* placesOf(value)).toEqual([`table ${LINES}`]);
				yield* remove(id);
				yield* isGone(id);
				expect(yield* placesOf(value)).toEqual([]);
			}
			expect(yield* rows.leftOut('import-spring')).toEqual(
				['refused', 'notNow', 'refused'].map((outcome) => ({
					id: null,
					settled: { outcome, reason: null }
				}))
			);
			expect((yield* ada.PilasterImportLeft({ id: 'import-spring', after: null })).rows).toEqual(
				[]
			);
		})
	));

test('a deleted record leaves each line of its file that has its SKU', () =>
	run(
		Effect.gen(function* () {
			const { ada, add, bring, placesOf, remove, isGone, sql } = yield* open;
			yield* add('by-hand', { sku: 'M-2' });
			yield* bring('import-spring', [
				[
					rowOf(1, { name: 'First', sku: 'M-1', price: 1 }),
					rowOf(2, { name: 'Zanzibar', sku: 'M-1', price: 1 }),
					rowOf(3, { name: 'Timbuktu', sku: 'M-2', price: 1 })
				],
				[
					rowOf(4, { name: 'Samarkand', sku: 'M-1' }, { reason: 'Price: Enter a price.' }),
					rowOf(5, { name: 'Valparaiso', sku: 'M-2', price: 1 })
				]
			]);
			const { rows } = yield* ada.PilasterImportLeft({ id: 'import-spring', after: null });
			expect(rows.map(({ line }) => line)).toEqual([2, 3, 4, 5]);
			yield* remove('by-hand');
			yield* isGone('by-hand');
			for (const value of ['Timbuktu', 'Valparaiso', 'M-2'])
				expect(yield* placesOf(value)).toEqual([]);
			expect(yield* placesOf('Zanzibar')).toEqual([`table ${LINES}`]);
			const [first] = yield* sql<{
				id: string;
			}>`SELECT id FROM ${sql(LINES)} WHERE outcome = 'done'`;
			yield* remove(first?.id ?? '');
			yield* isGone(first?.id ?? '');
			for (const value of ['First', 'Zanzibar', 'Samarkand', 'M-1'])
				expect(yield* placesOf(value)).toEqual([]);
		})
	));

test('a record that is deleted between the check and the start leaves its line empty from the first moment', () =>
	run(
		Effect.gen(function* () {
			const { ada, add, start, ended, settled, placesOf, remove, isGone, rows } = yield* open;
			yield* add('mug');
			const [checked] = yield* ada.PilasterImportCheck({
				of: 'Products',
				rows: [askedOf(1, { name: 'Zanzibar' }, { id: 'mug' })]
			});
			expect(checked).toMatchObject({ id: 'mug', revision: 1, reason: null });
			yield* remove('mug');
			yield* isGone('mug');
			yield* start('import-spring', 2, { existing: 'change' });
			const rowsOf = [change(1, 'mug', 'Zanzibar')];
			yield* ada.PilasterImportRows({ id: 'import-spring', part: 0, rows: rowsOf });
			const lines = yield* settled(rows.leftOut('import-spring'), ({ length }) => length > 0);
			expect(lines).toEqual([{ id: null, settled: { outcome: 'gone', reason: null } }]);
			yield* ada.PilasterImportRows({ id: 'import-spring', part: 1, rows: [] });
			expect(yield* ended('import-spring')).toMatchObject({
				stands: { how: 'done' },
				done: 0,
				leftOut: [{ outcome: 'gone', count: 1 }]
			});
			expect(yield* placesOf('Zanzibar')).toEqual([]);
			expect(yield* ada.ProductDetails({ id: 'mug' })).toMatchObject({
				removed: true,
				deletion: { state: 'finished' }
			});
		})
	));

test(
	'50 deletions that meet the writing of a part leave no value once they are finished',
	() =>
		run(
			Effect.gen(function* () {
				const { ada, add, start, placesOf, isGone } = yield* open;
				const early: string[] = [];
				yield* Effect.forEach(
					Array.from({ length: 50 }, (_, at) => at),
					Effect.fnUntraced(function* (at) {
						const [id, file, value] = [`mug-${at}`, `import-file-${at}`, `Zanzibar ${at}!`];
						yield* add(id);
						yield* ada.ArchiveProduct({ id });
						yield* start(file, 2, { existing: 'change' });
						const part = { id: file, part: 1, rows: [change(1, id, value)] };
						yield* Effect.all(
							[
								Effect.delay(ada.PilasterImportRows(part), `${(at * 7) % 60} millis`),
								Effect.delay(ada.DeleteProduct({ id }), `${(at * 13) % 340} millis`)
							],
							{ concurrency: 2 }
						);
						yield* isGone(id);
						early.push(...(yield* placesOf(value)));
					}),
					{ concurrency: 5 }
				);
				expect(early).toEqual([]);
			})
		),
	90_000
);

test('a deletion is finished after the part with the record has become lines, and stands as running until then', () =>
	run(
		Effect.gen(function* () {
			const { ada, add, start, directory, placesOf, remove, deletionOf, isGone } = yield* open;
			yield* add('mug');
			directory.isAway = true;
			yield* start('import-spring', 2, { existing: 'change' });
			const rows = [change(1, 'mug', 'Zanzibar')];
			yield* ada.PilasterImportRows({ id: 'import-spring', part: 1, rows });
			yield* remove('mug');
			yield* Effect.sleep('3 seconds');
			expect(yield* deletionOf('mug')).toBe('running');
			expect((yield* placesOf('Zanzibar')).length).toBeGreaterThan(0);
			directory.isAway = false;
			yield* isGone('mug');
			expect(yield* placesOf('Zanzibar')).toEqual([]);
		})
	));
