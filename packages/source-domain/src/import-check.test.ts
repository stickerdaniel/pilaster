import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Scope from 'effect/Scope';
import { afterAll, beforeAll, expect, test } from 'vitest';
import type { ImportAsked, ImportChecked } from '#repo/core/internal';
import { layerPostgres } from './postgres.ts';
import { openPlaces } from './testing/erasing.ts';
import { askedOf, openFiles, rowOf } from './testing/files.ts';
import { layerOneProcess } from './testing/one-process.ts';
import { startPostgres } from './testing/postgres.ts';
import * as Layer from 'effect/Layer';

const scope = Scope.makeUnsafe();
let postgres: Effect.Success<typeof startPostgres>;
beforeAll(async () => {
	postgres = await Effect.runPromise(Effect.provideService(startPostgres, Scope.Scope, scope));
}, 120_000);
afterAll(() => Effect.runPromise(Scope.close(scope, Exit.void)));

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

const mug = (line: number) => ({ name: `Mug ${line}`, sku: `M-${line}`, price: line });
const plain = (checked: ImportChecked) => ({ ...checked, line: 0, id: '' });

const openChecking = Effect.fn(function* (options: Parameters<typeof openFiles>[0] = {}) {
	const files = yield* openFiles(options);
	const { ada } = files;
	for (const [id, name, secret] of [
		['s1', 'ACME', false],
		['s2', 'Twins', false],
		['s3', 'Twins', false],
		['s4', 'Hidden Ltd', true],
		['s5', 'Old Ltd', false]
	] as const)
		yield* ada.CreateSupplier({ id, name, secret });
	yield* ada.CreateProduct({ id: 'a', ...mug(1), supplierId: 's1', label: 'red' });
	yield* ada.CreateProduct({ id: 'b', ...mug(2), supplierId: 's5' });
	yield* ada.CreateProduct({ id: 'c', ...mug(3), supplierId: 's2' });
	yield* ada.CreateProduct({ id: 'h', ...mug(4), secret: true });
	yield* ada.ArchiveSupplier({ id: 's5' });
	yield* files.settled(Effect.orDie(files.listed()), (records) => records.length === 4);
	files.lacking('bo', 'secrets', 'label');
	const bo = yield* files.as('bo');
	const checkOf =
		(client: typeof ada) =>
		(...rows: readonly ImportAsked[]) =>
			client.PilasterImportCheck({ of: 'Products', rows });
	return { ...files, bo, check: checkOf(ada), checkAsBo: checkOf(bo) };
});

test('a row meets its record by ID, by its SKU, by its file and by equal values, in this order', () =>
	run(
		Effect.gen(function* () {
			const { ada, check, listed, settled } = yield* openChecking();
			yield* ada.CreateProduct({ id: 'f1-7', ...mug(7) });
			yield* settled(Effect.orDie(listed()), (records) => records.length === 5);
			const checked = yield* check(
				askedOf(1, { ...mug(2), price: 5 }, { id: 'a' }),
				askedOf(2, { ...mug(2), price: 5 }),
				askedOf(7, { name: 'Mug 7', price: 8 }),
				askedOf(4, { name: 'Mug 3', price: 3 }),
				askedOf(5, mug(5)),
				askedOf(6, mug(6), { id: 'new' })
			);
			expect(checked).toMatchObject([
				{ line: 1, id: 'a', revision: 1, how: 'id', met: ['a'] },
				{ line: 2, id: 'b', revision: 1, how: 'key', met: ['b'], values: { price: 5 } },
				{ line: 7, id: 'f1-7', revision: 1, how: 'file', values: { price: 8 } },
				{ line: 4, id: 'c', revision: 1, how: 'values', values: {} },
				{ line: 5, id: 'f1-5', revision: null, how: null, met: [], record: null, reason: null },
				{ line: 6, id: 'new', revision: null, how: null, met: [] }
			]);
			expect(checked[1]).toMatchObject({ record: { ...mug(2), price: 2 }, reason: null });
		})
	));

test('a hidden supplier reads as an unknown one, and two of one name ask for the ID', () =>
	run(
		Effect.gen(function* () {
			const { checkAsBo } = yield* openChecking();
			const named = (line: number, supplierId: string) =>
				askedOf(line, mug(50), { names: { supplierId } });
			const [hidden, unknown, two, one, byId] = yield* checkAsBo(
				named(1, 'Hidden Ltd'),
				named(2, 'Nobody Ltd'),
				named(3, 'Twins'),
				named(4, 'ACME'),
				named(5, 's3')
			);
			expect(hidden?.reason).toBe('Supplier: No supplier is called Hidden Ltd.');
			expect(unknown?.reason).toBe('Supplier: No supplier is called Nobody Ltd.');
			expect(two?.reason).toBe('Supplier: Two suppliers are called Twins. Write the ID.');
			expect(one).toMatchObject({ reason: null, values: { supplierId: 's1' } });
			expect(byId).toMatchObject({ reason: null, values: { supplierId: 's3' } });
			const [seen, gone] = yield* checkAsBo(
				askedOf(1, { ...mug(50), supplierId: 's4' }),
				askedOf(2, { ...mug(50), supplierId: 'nobody' })
			);
			expect(seen && { ...plain(seen), values: {} }).toEqual(
				gone && { ...plain(gone), values: {} }
			);
		})
	));

test('a hidden record with the SKU of a row leaves no sign, and its ID is taken', () =>
	run(
		Effect.gen(function* () {
			const { check, checkAsBo, bring, bo } = yield* openChecking();
			expect(yield* check(askedOf(1, mug(4)))).toMatchObject([{ met: ['h'], how: 'key' }]);
			const [same, other] = yield* checkAsBo(askedOf(1, mug(4)), askedOf(2, mug(40)));
			expect(same && { ...plain(same), values: {} }).toEqual(
				other && { ...plain(other), values: {} }
			);
			const [taken] = yield* checkAsBo(askedOf(1, mug(60), { id: 'h' }));
			expect(taken).toMatchObject({ met: [], record: null, reason: 'This ID is taken.' });
			const rows = [rowOf(1, mug(4)), rowOf(2, mug(60), { id: 'h' })];
			expect(yield* bring('import-hidden', [rows], { client: bo })).toMatchObject({
				done: 1,
				leftOut: [{ outcome: 'refused', text: 'This ID is taken.', count: 1 }]
			});
		})
	));

test('a person who may not see a SKU cannot find out which ones are in use', () =>
	run(
		Effect.gen(function* () {
			const { as, lacking, bring } = yield* openChecking();
			lacking('bo', 'sku');
			const bo = yield* as('bo');
			const rows = [askedOf(1, mug(1)), askedOf(2, mug(77))];
			const [used, free] = yield* bo.PilasterImportCheck({ of: 'Products', rows });
			expect(used).toMatchObject({ id: 'f1-1', met: [], how: null, record: null });
			expect(used && { ...plain(used), values: {} }).toEqual(
				free && { ...plain(free), values: {} }
			);
			const sent = rows.map(({ line, values }) => rowOf(line, values));
			expect(yield* bring('import-guess', [sent], { client: bo })).toMatchObject({
				done: 0,
				leftOut: [{ count: 2, text: 'SKU: You do not have the right to set this.' }]
			});
		})
	));

test('a guess at a hidden label gets one answer, which holds no value of it', () =>
	run(
		Effect.gen(function* () {
			const { checkAsBo } = yield* openChecking();
			const guess = (label: string) => askedOf(1, { price: 1, label }, { id: 'a' });
			const [right] = yield* checkAsBo(guess('red'));
			const [wrong] = yield* checkAsBo(guess('blue'));
			const [unread] = yield* checkAsBo(askedOf(1, { price: 1 }, { id: 'a', unread: ['label'] }));
			expect(right).toEqual(wrong);
			expect(unread).toEqual(wrong);
			expect(right?.reason).toBe('Label: You do not have the right to set this.');
			expect(JSON.stringify(right)).not.toContain('red');
			expect(right?.record).toEqual({ price: 1 });
		})
	));

test('an exported row whose supplier is archived or has a twin changes its price alone', () =>
	run(
		Effect.gen(function* () {
			const { ada, check, bring } = yield* openChecking();
			const checked = yield* check(
				askedOf(1, { ...mug(2), price: 20 }, { id: 'b', names: { supplierId: 'Old Ltd' } }),
				askedOf(2, { ...mug(3), price: 30 }, { id: 'c', names: { supplierId: 'Twins' } })
			);
			expect(checked).toMatchObject([
				{
					id: 'b',
					record: { ...mug(2), supplierId: 's5' },
					labels: { supplierId: 'Old Ltd' }
				},
				{
					id: 'c',
					record: { ...mug(3), supplierId: 's2' },
					labels: { supplierId: 'Twins' }
				}
			]);
			expect(checked.map(({ values, reason }) => ({ values, reason }))).toEqual([
				{ values: { price: 20 }, reason: null },
				{ values: { price: 30 }, reason: null }
			]);
			const rows = checked.map(({ line, id, revision, met, values }) =>
				rowOf(line, values, { id, revision, met })
			);
			expect(yield* bring('import-prices', [rows], { existing: 'change' })).toMatchObject({
				done: 2,
				leftOut: []
			});
			expect((yield* ada.ProductDetails({ id: 'b' }))?.record).toMatchObject({
				price: 20,
				supplierId: 's5'
			});
		})
	));

test('a supplier is found by an email address that one supplier has and the person may see', () =>
	run(
		Effect.gen(function* () {
			const { ada, check, checkAsBo, lacking, settled } = yield* openChecking();
			for (const [id, email] of [
				['m1', 'one@mill.example'],
				['m2', 'both@mill.example'],
				['m3', 'both@mill.example']
			] as const)
				yield* ada.CreateSupplier({ id, name: `Mill ${id}`, email });
			yield* ada.CreateSupplier({ id: 'm4', name: 'one@mill.example' });
			yield* ada.CreateSupplier({ id: 'm5', name: 'Mill', email: 'last@mill.example' });
			const asked = (name: string) => askedOf(1, mug(9), { names: { supplierId: name } });
			const reasonOf = (found: readonly ImportChecked[]) => found[0]?.reason;
			const [last] = yield* settled(
				Effect.orDie(check(asked('last@mill.example'))),
				([row]) => row?.reason === null
			);
			expect(last?.values).toMatchObject({ supplierId: 'm5' });
			const [titled] = yield* check(asked('one@mill.example'));
			expect(titled?.values).toMatchObject({ supplierId: 'm4' });
			expect(reasonOf(yield* check(asked('both@mill.example')))).toBe(
				'Supplier: Two suppliers are called both@mill.example. Write the ID.'
			);
			lacking('bo', 'email');
			expect(reasonOf(yield* checkAsBo(asked('last@mill.example')))).toBe(
				'Supplier: No supplier is called last@mill.example.'
			);
		})
	));

const NAMES = ['Mug', 'Cup', 'Jug', 'Gift', '', 'M'.repeat(41), undefined, 7];
const PRICES = [0, 4, 5, 6, -1, undefined, 'four'];
const SUPPLIERS = ['s1', 's2', null, undefined, 's4', 's5', 'nobody'];
const LABELS = ['red', undefined, undefined, undefined, undefined, undefined];
const IDS = ['none', 'new', 'seen', 'hidden'] as const;

test(
	'of 2,000 random rows the run takes each one that the check calls good, and refuses each other one with the same reason',
	() =>
		run(
			Effect.gen(function* () {
				let seed = 20_261_228;
				const oneOf = <A>(among: readonly A[]) => {
					seed = (seed * 48_271) % 2_147_483_647;
					return among[seed % among.length] as A;
				};
				const { ada, bo, bring, listed, settled } = yield* openChecking();
				const kinds = Array.from({ length: 2000 }, () => oneOf(IDS));
				yield* Effect.forEach(
					kinds.entries(),
					([at, kind]) =>
						kind === 'seen' || kind === 'hidden'
							? ada.CreateProduct({
									id: `${kind}-${at}`,
									name: 'Old',
									sku: `O-${at}`,
									price: 4,
									supplierId: 's1',
									secret: kind === 'hidden'
								})
							: Effect.void,
					{ concurrency: 50 }
				);
				const last = `seen-${kinds.lastIndexOf('seen')}`;
				yield* settled(Effect.orDie(ada.ProductDetails({ id: last })), (found) => found !== null);
				yield* settled(Effect.orDie(listed()), (records) => records.length === 100);
				const asked = kinds.map((kind, at): ImportAsked => {
					const values = {
						name: oneOf(NAMES),
						sku: `R-${at}`,
						price: oneOf(PRICES),
						supplierId: oneOf(SUPPLIERS),
						label: oneOf(LABELS)
					};
					return askedOf(at + 1, JSON.parse(JSON.stringify(values)) as ImportAsked['values'], {
						id: kind === 'none' ? null : `${kind}-${at}`
					});
				});
				const tested = yield* Effect.forEach(
					[0, 1, 2, 3],
					Effect.fn(function* (part) {
						const id = `import-random-${part}`;
						const rows = asked.slice(part * 500, part * 500 + 500);
						const checked = yield* bo.PilasterImportCheck({ of: 'Products', rows });
						const sent = checked.map(({ line, id, revision, met }) =>
							rowOf(line, asked[line - 1]?.values ?? {}, { id, revision, met })
						);
						yield* bring(id, [sent], { client: bo, existing: 'change' });
						const left = yield* bo.PilasterImportLeft({ id, after: null });
						const said = new Map(left.rows.map(({ line, reason }) => [line, reason]));
						expect(checked.map(({ line }) => [line, said.get(line) ?? null])).toEqual(
							checked.map(({ line, reason }) => [line, reason])
						);
						return checked;
					}),
					{ concurrency: 1 }
				);
				const good = tested.flat().filter(({ reason }) => reason === null);
				expect(tested.flat()).toHaveLength(2000);
				expect(good.filter(({ revision }) => revision === null).length).toBeGreaterThan(50);
				expect(good.filter(({ revision }) => revision !== null).length).toBeGreaterThan(50);
				expect(new Set(tested.flat().map(({ reason }) => reason)).size).toBeGreaterThan(20);
			})
		),
	90_000
);

test('a check writes no row into any table', () =>
	run(
		Effect.gen(function* () {
			const { sql, database, tables } = yield* openPlaces(postgres);
			const { check } = yield* openChecking({
				store: layerPostgres(database),
				host: layerOneProcess.pipe(Layer.provide(database), Layer.orDie)
			});
			const counts = Effect.flatMap(tables, (names) =>
				Effect.forEach(
					names,
					(name) =>
						sql`SELECT ${name} AS name, count(*)::int AS rows FROM ${sql.literal(`"${name}"`)}`
				)
			);
			const settled = Effect.gen(function* () {
				let found = yield* counts;
				while (true) {
					yield* Effect.sleep('2 seconds');
					const next = yield* counts;
					if (JSON.stringify(next) === JSON.stringify(found)) return next;
					found = next;
				}
			});
			const before = yield* settled;
			yield* check(
				...Array.from({ length: 500 }, (_, at) =>
					askedOf(at + 1, mug(at + 1), { names: { supplierId: at % 2 ? 'ACME' : 'Twins' } })
				)
			);
			expect(yield* settled).toEqual(before);
		})
	));
