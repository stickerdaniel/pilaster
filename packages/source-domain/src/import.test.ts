import * as Cause from 'effect/Cause';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Layer from 'effect/Layer';
import * as Scope from 'effect/Scope';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { RecordStore } from './store.ts';
import {
	askedOf,
	importCommand,
	openFiles,
	rowOf,
	startServerWith,
	type Row
} from './testing/files.ts';
import { losingTheFirstOutcome } from './testing/lost-outcome.ts';
import { startPostgres } from './testing/postgres.ts';

const scope = Scope.makeUnsafe();
let postgres: Effect.Success<typeof startPostgres>;
beforeAll(async () => {
	postgres = await Effect.runPromise(Effect.provideService(startPostgres, Scope.Scope, scope));
}, 120_000);
afterAll(() => Effect.runPromise(Scope.close(scope, Exit.void)));

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));
const refusalOf = <A, E>(ask: Effect.Effect<A, E>) =>
	Effect.map(Effect.flip(ask), (failure) => (failure as { readonly _tag: string })._tag);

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
				const { ada, start, ended, listed, settled } = yield* open;
				const { commits: atLeast } = yield* ada.CreateProduct({ id: 'there', ...mug(99) });
				yield* ada.ProductCount({ search: '', filters: {} }, { atLeast });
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
				yield* settled(Effect.orDie(listed()), (records) => records.length === 59);
				const made = yield* ada.ProductDetails({ id: 'f1-3' });
				expect(made?.record).toMatchObject(mug(3));
				expect(made?.history).toHaveLength(1);
			})
		));

	test('a file that comes twice makes its records once, also when two people start it at once', () =>
		run(
			Effect.gen(function* () {
				const { as, ada, bring, listed, settled } = yield* open;
				const bo = yield* as('bo');
				const rows = mugs(1, 10);
				const both = yield* Effect.all(
					[
						bring('import-of-ada', [rows], { client: ada }),
						bring('import-of-bo', [rows], { client: bo })
					],
					{ concurrency: 2 }
				);
				expect(both.reduce((sum, { done }) => sum + done, 0)).toBe(10);
				expect(both.flatMap(({ leftOut }) => leftOut.map(({ text }) => text))).toEqual(
					both.filter(({ done }) => done < 10).map(() => 'This product is there already.')
				);
				yield* settled(Effect.orDie(listed()), (records) => records.length === 10);
				const again = yield* ada.PilasterImportCheck({
					of: 'Products',
					rows: rows.map(({ line, values }) => askedOf(line, values))
				});
				expect(again.map(({ met }) => met)).toEqual(rows.map(({ id }) => [id]));
				expect(yield* bring('import-again', [rows])).toMatchObject({
					done: 0,
					leftOut: [{ outcome: 'notNow', count: 10 }]
				});
				for (const { id } of rows)
					expect((yield* ada.ProductDetails({ id }))?.history).toHaveLength(1);
			})
		));

	test('ten new rows without ID and SKU in an exported file make ten records when two people bring it in at once', () =>
		run(
			Effect.gen(function* () {
				const { as, ada, bring, listed, settled } = yield* open;
				const old = mugs(1, 5);
				yield* bring('import-before', [old]);
				yield* settled(Effect.orDie(listed()), (records) => records.length === 5);
				const file = [
					...old.map(({ line, id, values }) => askedOf(line, values, { id })),
					...mugs(6, 15).map(({ line, values }) => askedOf(line, { ...values, sku: '' }))
				];
				const clients = [ada, yield* as('bo')];
				const checked = yield* Effect.forEach(
					clients,
					(client) => client.PilasterImportCheck({ of: 'Products', rows: file }),
					{ concurrency: 2 }
				);
				expect(checked[0]).toEqual(checked[1]);
				const both = yield* Effect.forEach(
					clients,
					(client, at) => {
						const rows = (checked[at] ?? [])
							.filter(({ revision }) => revision === null)
							.map(({ line, id, values }) => rowOf(line, values, { id }));
						return bring(`import-${at}-exported`, [rows], { client });
					},
					{ concurrency: 2 }
				);
				expect(both.reduce((sum, { done }) => sum + done, 0)).toBe(10);
				const records = yield* settled(Effect.orDie(listed()), (found) => found.length === 15);
				expect(records).toHaveLength(15);
			})
		));

	test(
		'"Change them" writes the 100 rows of 500 that differ, and names Bo for the row that Bo changed',
		() =>
			run(
				Effect.gen(function* () {
					const { as, ada, bring, settled, listed, rows } = yield* open;
					const bo = yield* as('bo');
					expect(yield* bring('import-all', [mugs(1, 500)])).toMatchObject({ done: 500 });
					yield* settled(Effect.orDie(listed()), (records) => records.length === 100);
					const checked = yield* ada.PilasterImportCheck({
						of: 'Products',
						rows: mugs(1, 500).map(({ line, values }) =>
							askedOf(line, line % 5 === 0 ? { ...values, price: 1000 + line } : values)
						)
					});
					const differing = checked.filter(({ values }) => Object.keys(values).length > 0);
					expect(differing).toHaveLength(100);
					yield* bo.UpdateProduct({ id: 'f1-10', revision: 1, changes: { price: 7 } });
					const answer = yield* bring(
						'import-prices',
						[
							differing.map(({ line, id, revision, met, values }) =>
								rowOf(line, values, { id, revision, met })
							)
						],
						{ existing: 'change' }
					);
					expect(answer).toMatchObject({
						done: 99,
						leftOut: [{ outcome: 'refused', count: 1, text: 'Price: Bo changed it meanwhile.' }]
					});
					const kept = yield* rows.leftOut('import-prices');
					expect(kept).toHaveLength(1);
					const revisionOf = (id: string) =>
						Effect.map(ada.ProductDetails({ id }), (found) => found?.history.length);
					expect(yield* revisionOf('f1-5')).toBe(2);
					expect(yield* revisionOf('f1-6')).toBe(1);
					expect((yield* ada.ProductDetails({ id: 'f1-10' }))?.record.price).toBe(7);
				})
			),
		60_000
	);

	test('a record that somebody made with the SKU of a row meanwhile leaves the row as "already there"', () =>
		run(
			Effect.gen(function* () {
				const { ada, start, ended, listed, settled } = yield* open;
				yield* start('import-spring', 2);
				yield* ada.PilasterImportRows({ id: 'import-spring', part: 0, rows: mugs(1, 5) });
				yield* ada.CreateProduct({ id: 'by-hand', ...mug(3) });
				yield* ada.CreateProduct({ id: 'twin-1', ...mug(4) });
				yield* ada.CreateProduct({ id: 'twin-2', ...mug(4) });
				yield* settled(Effect.orDie(listed()), (records) => records.length === 3);
				yield* ada.PilasterImportRows({ id: 'import-spring', part: 1, rows: [] });
				expect(yield* ended('import-spring')).toMatchObject({
					done: 3,
					leftOut: [
						{
							outcome: 'refused',
							text: 'SKU: Two products have the SKU M-4. Write the ID.',
							count: 1
						},
						{ outcome: 'notNow', text: 'This product is there already.', count: 1 }
					]
				});
			})
		));

	test('a row whose outcome got lost after its save counts as done, also when somebody then makes a record with its SKU', () =>
		run(
			Effect.gen(function* () {
				const { sent, meanwhile, layer } = losingTheFirstOutcome();
				const store = Layer.provide(layer, yield* database);
				const { ada, bring, listed, settled } = yield* openFiles({ store });
				const byHand = Effect.andThen(
					ada.CreateProduct({ id: 'by-hand', ...mug(1) }),
					settled(Effect.orDie(listed()), (records) => records.length === 2)
				);
				meanwhile.push(Effect.orDie(Effect.asVoid(byHand)));
				const answer = yield* bring('import-spring', [mugs(1, 1)]);
				expect(answer).toMatchObject({ stands: { how: 'done' }, done: 1, leftOut: [] });
				expect(sent).toEqual(['f1-1', 'f1-1']);
				expect((yield* listed()).map(({ id }) => id)).toEqual(['by-hand', 'f1-1']);
			})
		));

	test('of two rows with one SKU on both sides of a part border the first goes in, and the second names its line', () =>
		run(
			Effect.gen(function* () {
				const { ada, bring, listed, settled } = yield* open;
				const twin = rowOf(12, { ...mug(11), name: 'Twin' });
				const same = rowOf(13, mug(13), { id: 'f1-2' });
				const answer = yield* bring('import-spring', [
					mugs(2, 11),
					[twin, same, rowOf(14, mug(14))]
				]);
				expect(answer).toMatchObject({
					done: 11,
					leftOut: [
						{ outcome: 'refused', count: 1, text: 'The SKU stands in an earlier line too.' },
						{ outcome: 'refused', count: 1, text: 'The ID stands in an earlier line too.' }
					]
				});
				const { rows } = yield* ada.PilasterImportLeft({ id: 'import-spring', after: null });
				expect(rows.map(({ line, reason }) => [line, reason])).toEqual([
					[12, 'SKU M-11 stands in line 11 too.'],
					[13, 'ID f1-2 stands in line 2 too.']
				]);
				yield* settled(Effect.orDie(listed()), (records) => records.length === 11);
			})
		));

	test('a tab that closes after two of three parts leaves no record, and the import says so after ten minutes', () =>
		run(
			Effect.gen(function* () {
				const { ada, start, ended, listed, time, settled, rows } = yield* open;
				yield* start('import-spring', 3);
				yield* ada.PilasterImportRows({ id: 'import-spring', part: 0, rows: mugs(1, 5) });
				yield* ada.PilasterImportRows({ id: 'import-spring', part: 2, rows: mugs(6, 9) });
				yield* settled(rows.leftOut('import-spring'), (lines) => lines.length === 9);
				yield* time.jump('9 minutes');
				yield* Effect.sleep('1500 millis');
				expect((yield* ada.PilasterRunAnswer({ id: 'import-spring' })).stands).toMatchObject({
					_tag: 'Waiting'
				});
				yield* time.jump('1 minute');
				expect(yield* ended('import-spring')).toMatchObject({
					stands: { how: 'stopped', reason: { _tag: 'FileMissing', came: 2, of: 3 } },
					done: 0,
					leftOut: []
				});
				expect(yield* rows.leftOut('import-spring')).toEqual([]);
				expect(yield* listed()).toEqual([]);
				const late = { id: 'import-spring', part: 1, rows: mugs(10, 11) };
				expect(yield* refusalOf(ada.PilasterImportRows(late))).toBe('PilasterRunOver');
			})
		));

	test(
		'a right that ends in the middle stops the import before its next turn',
		() =>
			run(
				Effect.forEach(
					['SignedIn', 'MayImport', 'MayList', 'MayOpen', 'MayCreate'],
					Effect.fnUntraced(function* (right) {
						const { as, start, lacking, people, ended, settled, greeted } = yield* openFiles({
							store: yield* database,
							pace: { inATurn: 4 }
						});
						const bo = yield* as('bo');
						yield* start('import-spring', 1, { client: bo });
						yield* bo.PilasterImportRows({ id: 'import-spring', part: 0, rows: mugs(1, 400) });
						yield* settled(
							Effect.sync(() => greeted.length),
							(count) => count > 0
						);
						lacking('bo', right);
						yield* Effect.sleep('1500 millis');
						const reached = greeted.length;
						expect(reached).toBeLessThan(400);
						yield* Effect.sleep('500 millis');
						expect(greeted.length).toBe(reached);
						people.set('bo', { id: 'bo', name: 'Bo', lacks: [] });
						const answer = yield* ended('import-spring', bo);
						expect(answer).toMatchObject({
							stands: { how: 'stopped', reason: { _tag: 'RightGone' } },
							leftOut: [{ outcome: 'left', count: 400 - answer.done }]
						});
					}),
					{ concurrency: 'unbounded' }
				)
			),
		60_000
	);

	test('an import names its 50 most frequent reasons and counts the other rows', () =>
		run(
			Effect.gen(function* () {
				const { ada, bring } = yield* open;
				const out = (line: number, reason: string) => rowOf(line, {}, { cells: ['x'], reason });
				const answer = yield* bring('import-spring', [
					[
						...Array.from({ length: 70 }, (_, at) => out(at + 1, `Reason ${at + 1}`)),
						...Array.from({ length: 3 }, (_, at) => out(at + 71, 'Reason 70'))
					]
				]);
				expect(answer.leftOut).toHaveLength(51);
				expect(answer.leftOut[0]).toMatchObject({ outcome: 'refused', text: null, count: 20 });
				expect(answer.leftOut[1]).toMatchObject({
					outcome: 'refused',
					text: 'Reason 70',
					count: 4
				});
				const { rows } = yield* ada.PilasterImportLeft({ id: 'import-spring', after: null });
				expect(rows.map(({ reason }) => reason)).toContain('Reason 69');
			})
		));

	test('7 days after its end an import has left its id and nothing else', () =>
		run(
			Effect.gen(function* () {
				const { ada, bring, time, settled, rows } = yield* open;
				yield* bring('import-spring', [[rowOf(1, { name: '' })]]);
				yield* time.jump('6 days');
				yield* Effect.sleep('100 millis');
				expect(
					(yield* ada.PilasterImportLeft({ id: 'import-spring', after: null })).rows
				).toHaveLength(1);
				yield* time.jump('1 day');
				yield* settled(rows.leftOut('import-spring'), (lines) => lines.length === 0);
				const left = ada.PilasterImportLeft({ id: 'import-spring', after: null });
				expect(yield* refusalOf(left)).toBe('PilasterRunMissing');
			})
		));

	test('an action on many takes the records that an import made, and none that it changed', () =>
		run(
			Effect.gen(function* () {
				const { as, ada, bring, ended, listed, settled } = yield* open;
				yield* ada.CreateProduct({ id: 'old', ...mug(50) });
				const changed = rowOf(4, { price: 9 }, { id: 'old', revision: 1, met: ['old'] });
				const parts = [[...mugs(1, 3), changed]];
				const answer = yield* bring('import-spring', parts, { existing: 'change' });
				expect(answer).toMatchObject({ done: 4, made: 3 });
				yield* settled(Effect.orDie(listed()), (records) => records.length === 4);
				const chosen = { run: 'import-spring' };
				const bo = yield* as('bo');
				expect(yield* refusalOf(bo.ArchiveProductOnMany({ id: 'of-bo', chosen }))).toBe(
					'PilasterRunMissing'
				);
				yield* ada.ArchiveProductOnMany({ id: 'clean', chosen });
				expect(yield* ended('clean')).toMatchObject({ done: 3, leftOut: [] });
				const stands = yield* Effect.forEach(['f1-1', 'f1-3', 'old'], (id) =>
					Effect.map(ada.ProductDetails({ id }), (found) => found?.record.archived)
				);
				expect(stands).toEqual([true, true, false]);
				const other = ada.ArchiveProductOnMany({ id: 'of-a-run', chosen: { run: 'clean' } });
				expect(yield* refusalOf(other)).toBe('PilasterRunMissing');
			})
		));
});

test('the check, the start and each part are refused without any one of five rights, and without the right to change for changes', () =>
	run(
		Effect.gen(function* () {
			const { as, start, lacking, ada } = yield* openFiles();
			const bo = yield* as('bo');
			const asks = (id: string, existing: 'leaveOut' | 'change' = 'leaveOut') =>
				Effect.all([
					refusalOf(bo.PilasterImportCheck({ of: 'Products', rows: [askedOf(1, mug(1))] })),
					refusalOf(start(`import-new-${id}`, 1, { client: bo, existing })),
					refusalOf(bo.PilasterImportRows({ id, part: 0, rows: mugs(1, 1) })),
					refusalOf(bo.PilasterImportLeft({ id, after: null }))
				]);
			yield* start('import-open', 2, { client: bo });
			for (const right of ['MayImport', 'MayList', 'MayOpen', 'MayCreate']) {
				lacking('bo', right);
				expect([right, yield* asks('import-open')]).toEqual([
					right,
					['PilasterImportRefused', 'NotAllowed', 'PilasterImportRefused', 'PilasterImportRefused']
				]);
			}
			lacking('bo', 'SignedIn');
			expect(yield* asks('import-open')).toEqual(Array.from({ length: 4 }, () => 'NotAllowed'));
			lacking('bo');
			yield* start('import-changes', 1, { client: bo, existing: 'change' });
			lacking('bo', 'MayChange');
			expect(
				yield* Effect.all([
					refusalOf(start('import-new', 1, { client: bo, existing: 'change' })),
					refusalOf(bo.PilasterImportRows({ id: 'import-changes', part: 0, rows: mugs(1, 1) }))
				])
			).toEqual(['PilasterImportRefused', 'PilasterImportRefused']);
			expect(
				yield* bo.PilasterImportCheck({ of: 'Products', rows: [askedOf(1, mug(1))] })
			).toMatchObject([{ line: 1, reason: null }]);
			lacking('bo');
			const change = [rowOf(1, { price: 2 }, { revision: 1 })];
			expect(
				yield* refusalOf(bo.PilasterImportRows({ id: 'import-open', part: 0, rows: change }))
			).toBe('PilasterImportRefused');
			const unknown = ada.PilasterImportCheck({ of: 'Suppliers', rows: [] });
			expect(yield* refusalOf(unknown)).toBe('PilasterImportRefused');
		})
	));

test('an import that changed records tells its rows and reasons only with the right to change', () =>
	run(
		Effect.gen(function* () {
			const { as, ada, start, bring, lacking } = yield* openFiles();
			const bo = yield* as('bo');
			yield* ada.CreateProduct({ id: 'there', ...mug(1) });
			const renamed = yield* ada.RenameProduct({ id: 'there', name: 'Cup' });
			yield* ada.ProductDetails({ id: 'there' }, { atLeast: renamed });
			const change = rowOf(1, { name: 'Bowl' }, { id: 'there', revision: 1, cells: ['Bowl'] });
			const unread = rowOf(2, {}, { cells: ['x'], reason: 'Price: Write a number.' });
			yield* bring('import-changes', [[change, unread]], { client: bo, existing: 'change' });
			yield* bring('import-new', [[unread]], { client: bo });
			const file = 'products.csv';
			const tellsOf = (id: string) =>
				Effect.all([
					bo.PilasterImportLeft({ id, after: null }).pipe(
						Effect.map(({ rows }) => rows.map(({ reason }) => reason)),
						Effect.catchTag('PilasterImportRefused', ({ _tag }) => Effect.succeed(_tag))
					),
					Effect.map(bo.PilasterRunAnswer({ id }), ({ input, leftOut }) => ({
						file: input && (input as { readonly file: string }).file,
						leftOut: leftOut.map(({ text, count }) => [text, count])
					}))
				]);
			const met = 'Name: Ada changed it meanwhile.';
			const odd = 'Price: Write a number.';
			const changes = [
				[met, odd],
				{
					file,
					leftOut: [
						[met, 1],
						[odd, 1]
					]
				}
			];
			expect(yield* tellsOf('import-changes')).toEqual(changes);
			yield* start('import-going', 1, { client: bo, existing: 'change' });
			lacking('bo', 'MayChange');
			expect(yield* tellsOf('import-changes')).toEqual([
				'PilasterImportRefused',
				{ file: null, leftOut: [[null, 2]] }
			]);
			expect(yield* tellsOf('import-going')).toEqual([
				'PilasterImportRefused',
				{ file: null, leftOut: [] }
			]);
			expect(yield* tellsOf('import-new')).toEqual([[odd], { file, leftOut: [[odd, 1]] }]);
			lacking('bo');
			expect(yield* tellsOf('import-changes')).toEqual(changes);
		})
	));

test('a part for the import of somebody else, for an unknown one and out of range get one answer', () =>
	run(
		Effect.gen(function* () {
			const { as, ada, start } = yield* openFiles();
			const bo = yield* as('bo');
			yield* start('import-of-bo', 1, { client: bo });
			yield* start('import-of-ada', 1);
			const answers = yield* Effect.forEach(
				[
					['import-of-bo', 0],
					['import-unknown', 0],
					['import-of-ada', 1],
					['import-of-ada', -1]
				] as const,
				([id, part]) => Effect.flip(ada.PilasterImportRows({ id, part, rows: mugs(1, 2) }))
			);
			expect(new Set(answers.map((answer) => JSON.stringify(answer)))).toEqual(
				new Set(['{"_tag":"PilasterRunMissing"}'])
			);
			const left = (id: string) => refusalOf(ada.PilasterImportLeft({ id, after: null }));
			expect([yield* left('import-of-bo'), yield* left('import-unknown')]).toEqual([
				'PilasterRunMissing',
				'PilasterRunMissing'
			]);
		})
	));

test('a policy knows the records of an import, and nobody else can use their ids', () =>
	run(
		Effect.gen(function* () {
			const { ada, bring, greeted, settled } = yield* openFiles();
			yield* ada.CreateProduct({ id: 'by-hand', ...mug(50) }, { commandId: 'tuesday' });
			yield* bring('import-spring', [mugs(1, 3)]);
			yield* settled(
				Effect.sync(() => greeted.length),
				(count) => count === 4
			);
			expect(greeted.filter(({ isImport }) => !isImport)).toEqual([
				{ id: 'by-hand', isImport: false }
			]);
			const forged = ada.CreateProduct({ id: 'x', ...mug(51) }, { commandId: 'import-tuesday/1' });
			const exit = yield* Effect.exit(forged);
			expect(Exit.isFailure(exit)).toBe(true);
			const run = { id: 'import-tuesday', chosen: { ids: ['by-hand'] } };
			expect(Exit.isFailure(yield* Effect.exit(ada.ArchiveProductOnMany(run)))).toBe(true);
			expect(Exit.isFailure(yield* Effect.exit(bring('spring-import', [[]])))).toBe(true);
			expect((yield* ada.ProductDetails({ id: 'by-hand' }))?.record.archived).toBe(false);
			expect(yield* ada.ProductDetails({ id: 'x' })).toBeNull();
		})
	));

test('a key that more than 500 records share keeps its row out, and the good rows of the part go in', () =>
	run(
		Effect.gen(function* () {
			const { ada, bring, settled } = yield* openFiles();
			const sharing = Array.from({ length: 501 }, (_, at) => `shares-${at}`);
			yield* Effect.forEach(
				sharing,
				(id) => ada.CreateProduct({ id, name: 'Mug', sku: 'none', price: 1 }),
				{ concurrency: 16 }
			);
			const values = [
				{ name: 'Cup', sku: 'none', price: 1 },
				{ name: 'Pot', sku: 'P', price: 1 }
			];
			const reason = 'SKU: 501 products have the SKU none. Write the ID.';
			const rows = values.map((values, at) => askedOf(at + 1, values));
			const checked = yield* settled(
				Effect.orDie(ada.PilasterImportCheck({ of: 'Products', rows })),
				([shared]) => shared?.reason === reason
			);
			const part = checked.map(({ line, id, revision, met, reason }, at) =>
				rowOf(line, values[at] ?? {}, { id, revision, met, reason })
			);
			expect(yield* bring('import-spring', [part])).toMatchObject({
				done: 1,
				leftOut: [{ outcome: 'refused', text: reason, count: 1 }]
			});
		})
	));

test('a file that comes in as new three times makes three sets of records, and a second click makes none', () =>
	run(
		Effect.gen(function* () {
			const { ada, bring, listed, settled } = yield* openFiles();
			const notes = (run: number) =>
				[1, 2].map((line) =>
					rowOf(line, { name: 'Same', sku: '', price: 1 }, { id: `import-${run}-${line}` })
				);
			for (const run of [100, 200, 300]) yield* bring(`import-${run}`, [notes(run)]);
			const again = ada.ProductImport(
				{
					id: 'import-300',
					file: 'products.csv',
					columns: [],
					rows: 1,
					parts: 1,
					existing: 'leaveOut'
				},
				{ commandId: 'another' }
			);
			expect(yield* refusalOf(again)).toBe('PilasterRunIdTaken');

			const records = yield* settled(Effect.orDie(listed()), (records) => records.length === 6);
			expect(records).toHaveLength(6);
		})
	));

test('the panel checks, starts and sends an import through its source', () =>
	run(
		Effect.gen(function* () {
			const { panelOf, ended } = yield* openFiles();
			const { imports } = yield* panelOf('ada');
			if (!imports || !importCommand) return expect.unreachable('The Api serves imports');
			const [checked] = yield* imports.check('Products', [askedOf(1, mug(1))]);
			expect(checked).toMatchObject({ id: 'f1-1', reason: null });
			const begun = {
				id: 'import-spring',
				file: 'products.csv',
				columns: ['Name'],
				rows: 1,
				parts: 1,
				existing: 'leaveOut'
			} as const;
			yield* imports.start(importCommand, begun);
			yield* imports.start(importCommand, begun);
			const part = [rowOf(1, { name: '' })];
			yield* imports.give('import-spring', 0, part);
			yield* imports.give('import-spring', 0, part);
			expect((yield* ended('import-spring')).leftOut).toHaveLength(1);
			expect((yield* imports.left('import-spring', null)).rows).toMatchObject([
				{
					line: 1,
					reason:
						'Name: Enter a value with a length of at least 1. SKU: Enter a sku. Price: Enter a price.'
				}
			]);
		})
	));

test('a script that sends a line, a revision or an id beyond the limits is refused, and the import goes on', () =>
	run(
		Effect.gen(function* () {
			const { ada, start, ended } = yield* openFiles();
			yield* start('import-spring', 1);
			for (const row of [
				rowOf(2 ** 31, mug(1), { id: 'a' }),
				rowOf(1, mug(1), { revision: 2 ** 31 }),
				rowOf(1, mug(1), { id: 'x'.repeat(401) }),
				rowOf(1, mug(1), { id: 'a\0' }),
				rowOf(1, mug(1), { id: '\ud800' }),
				rowOf(1, mug(1), { cells: Array.from({ length: 101 }, () => '') })
			]) {
				const part = { id: 'import-spring', part: 0, rows: [row] };
				const exit = yield* Effect.exit(ada.PilasterImportRows(part));
				expect(Exit.isFailure(exit)).toBe(true);
			}
			const many = { id: 'import-spring', part: 0, rows: mugs(1, 501) };
			expect(Exit.isFailure(yield* Effect.exit(ada.PilasterImportRows(many)))).toBe(true);
			const odd = rowOf(1, { ...mug(1), name: 'Mug \0' }, { cells: ['\0', '\ud800'] });
			yield* ada.PilasterImportRows({ id: 'import-spring', part: 0, rows: [odd] });
			expect(yield* ended('import-spring')).toMatchObject({ stands: { how: 'done' } });
		})
	));

test.each([
	['price', 'Sales would find the record of a row by price, and this field holds no text'],
	['secret', 'Sales would find the record of a row by price, and this field holds no text'],
	['title', 'The field reason of Sales has the title "Why this row stayed out"'],
	['action', 'Sales has imports and an action with the name Import']
] as const)('a server refuses at its start imports with a wrong %s', (mistake, message) =>
	run(
		Effect.gen(function* () {
			yield* startServerWith('none');
			const exit = yield* Effect.exit(startServerWith(mistake));
			expect(Exit.isFailure(exit) && Cause.pretty(exit.cause)).toContain(message);
		})
	)
);
