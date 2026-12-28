import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Scope from 'effect/Scope';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { RecordStore } from './store.ts';
import { askedOf, openFiles, rowOf, type Row } from './testing/files.ts';
import { startPostgres } from './testing/postgres.ts';

const scope = Scope.makeUnsafe();
let postgres: Effect.Success<typeof startPostgres>;
beforeAll(async () => {
	postgres = await Effect.runPromise(Effect.provideService(startPostgres, Scope.Scope, scope));
}, 120_000);
afterAll(() => Effect.runPromise(Scope.close(scope, Exit.void)));

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));
const mug = (line: number) => ({ name: `Mug ${line}`, sku: `M-${line}`, price: line });
const mugs = (from: number, to: number, more: (line: number) => Partial<Row> = () => ({})) =>
	Array.from({ length: to - from + 1 }, (_, at) =>
		rowOf(from + at, mug(from + at), more(from + at))
	);

describe.each([
	['memory', Effect.succeed(RecordStore.layerMemory)],
	['Postgres', Effect.suspend(() => Effect.map(postgres.emptyDatabase, ({ store }) => store))]
] as const)('an import with its lines in %s', (_, database) => {
	const open = Effect.flatMap(database, (store) => openFiles({ store }));

	test('60 rows in two parts, each sent twice, make 58 records and name the 2 that stayed out', () =>
		run(
			Effect.gen(function* () {
				const { ada, start, ended, listed } = yield* open;
				yield* ada.CreateProduct({ id: 'there', ...mug(99) });
				const first = mugs(1, 30, (line) =>
					line === 7 ? { values: { ...mug(7), name: 'M'.repeat(41) } } : {}
				);
				const second = mugs(31, 60, (line) => (line === 40 ? { id: 'there' } : {}));
				yield* start('import-spring', 2);
				for (const [part, rows] of [first, first, second, second].entries())
					yield* ada.PilasterImportRows({ id: 'import-spring', part: part >> 1, rows });
				expect(yield* ended('import-spring')).toMatchObject({
					resource: 'Products',
					action: 'Import',
					input: { file: 'products.csv', columns: ['Name', 'SKU', 'Price'] },
					stands: { how: 'done', reason: null },
					done: 58,
					leftOut: [
						{
							outcome: 'refused',
							count: 1,
							text: 'Name: Enter a value with a length of at most 40.',
							records: []
						},
						{ outcome: 'notNow', count: 1, text: 'This product is there already.' }
					],
					again: []
				});
				expect(yield* ada.PilasterImportLeft({ id: 'import-spring', after: null })).toEqual({
					columns: ['Name', 'SKU', 'Price'],
					rows: [
						{
							line: 7,
							cells: ['Mug 7', 'M-7', '7'],
							reason: 'Name: Enter a value with a length of at most 40.'
						},
						{
							line: 40,
							cells: ['Mug 40', 'M-40', '40'],
							reason: 'This product is there already.'
						}
					],
					next: null
				});
				expect((yield* ada.PilasterPulse({ desk: null })).runs).toMatchObject([
					{ id: 'import-spring', count: 60, done: 58, left: 0, leftOut: 2 }
				]);
				const records = yield* listed();
				expect(records).toHaveLength(59);
				const made = yield* ada.ProductDetails({ id: 'f1-3' });
				expect(made?.record).toMatchObject(mug(3));
				expect(made?.history).toHaveLength(1);
			})
		));
});

void askedOf;
