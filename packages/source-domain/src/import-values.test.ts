import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Layer from 'effect/Layer';
import * as Scope from 'effect/Scope';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import type { ImportAsked, ImportChecked } from '#repo/core/internal';
import { layerPostgres } from './postgres.ts';
import { openPlaces } from './testing/erasing.ts';
import { askedOf, openFiles, rowOf, type Row } from './testing/files.ts';
import { layerOneProcess } from './testing/one-process.ts';
import { startPostgres } from './testing/postgres.ts';

const scope = Scope.makeUnsafe();
let postgres: Effect.Success<typeof startPostgres>;
beforeAll(async () => {
	postgres = await Effect.runPromise(Effect.provideService(startPostgres, Scope.Scope, scope));
}, 120_000);
afterAll(() => Effect.runPromise(Scope.close(scope, Exit.void)));

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

const UNREAD = 'The server could not read this row. It has the reason in its log.';
const NUL = String.fromCharCode(0);
const LONE = String.fromCharCode(0xd800);
const [LONG, MANY] = ['x'.repeat(5000), 'x'.repeat(401)];

const ODD: readonly unknown[] = [
	NUL,
	`a${NUL}b`,
	LONE,
	LONG,
	'',
	1e308,
	-0.5,
	2 ** 60,
	true,
	null,
	[],
	['x'],
	[null],
	[{ id: 1 }],
	{},
	{ a: 1 },
	{ in: 'x' },
	{ in: [null, {}] },
	{ contains: 5 },
	{ startsWith: null },
	{ some: 1 }
];
const oddly = (values: object, field: string, odd: unknown) =>
	JSON.parse(
		JSON.stringify(values).replace(/\}$/u, `,${JSON.stringify(field)}:${JSON.stringify(odd)}}`)
	) as Row['values'];

describe.each(['memory', 'Postgres'] as const)('the values of a file on %s', (kind) => {
	const open = Effect.gen(function* () {
		if (kind === 'memory') return yield* openFiles();
		const { database } = yield* openPlaces(postgres);
		return yield* openFiles({
			store: layerPostgres(database),
			host: layerOneProcess.pipe(Layer.provide(database), Layer.orDie)
		});
	});
	type Files = Effect.Success<typeof open>;

	const comparing = Effect.fnUntraced(function* (
		{ ada, ended }: Files,
		of: 'Products' | 'GiftSets',
		asked: readonly ImportAsked[]
	) {
		const checked = yield* ada.PilasterImportCheck({ of, rows: asked });
		const id = `import-${of}-values`;
		const start = { file: `a${NUL}.csv`, columns: [`b${NUL}`], rows: asked.length, parts: 1 };
		const input = { id, ...start, existing: 'change' } as const;
		yield* of === 'Products' ? ada.ProductImport(input) : ada.GiftSetImport(input);
		const rows = checked.map(({ line, id, revision, met }, at) =>
			rowOf(line, asked[at]?.values ?? {}, { id, revision, met, cells: [`c${NUL}`] })
		);
		yield* ada.PilasterImportRows({ id, part: 0, rows });
		const answer = yield* ended(id);
		const left = yield* ada.PilasterImportLeft({ id, after: null });
		const reasons = new Map(left.rows.map(({ line, reason }) => [line, reason]));
		const said = checked.map(({ line, reason }) => [line, reason]);
		return {
			checked,
			answer,
			said,
			did: said.map(([line]) => [line, reasons.get(Number(line)) ?? null])
		};
	});

	test('a row that lacks an inner value stays out with its reason, and the others go in', () =>
		run(
			Effect.gen(function* () {
				const files = yield* open;
				const set = (name: string, more: object = {}) => ({
					name,
					title: { en: 'Mug', de: 'Tasse' },
					sizes: [{ id: 's', name: 'S', price: 1 }],
					...more
				});
				const sizes = (...sizes: readonly unknown[]) => set('Sizes', { sizes });
				const rows = [
					set('One'),
					{ name: 'Two', sizes: [] },
					set('Three', { title: { en: 'Mug' } }),
					sizes({ id: 's', name: 'S', price: null }),
					sizes('small', 'large'),
					sizes(null),
					sizes({ id: 7, name: 'S', price: 1 }),
					set('Lost'),
					set('Broken'),
					set('Last')
				].map((values, at) => askedOf(at + 1, values as Row['values']));
				const { said, did, answer } = yield* comparing(files, 'GiftSets', rows);
				expect(did).toEqual(said);
				expect(said).toEqual([
					[1, null],
					[2, 'Title, English: Enter a title. Title, German: Enter a title.'],
					[3, null],
					[4, 'Sizes, Price: Enter a valid price.'],
					[5, 'Sizes: Enter a valid sizes.'],
					[6, 'Sizes: Enter a valid sizes.'],
					[7, 'Sizes: Enter a valid sizes.'],
					[8, 'This field does not exist.'],
					[9, UNREAD],
					[10, null]
				]);
				expect(answer).toMatchObject({ stands: { how: 'done' }, done: 3 });
			})
		));

	test(
		'no value ends a call of the check or keeps an import from its end',
		() =>
			run(
				Effect.gen(function* () {
					const files = yield* open;
					const { ada, listed, settled } = files;
					yield* ada.CreateProduct({ id: 'there', name: 'There', sku: 'T', price: 1 });
					yield* settled(Effect.orDie(listed()), (records) => records.length === 1);
					const usual = { name: 'Mug', price: 1 };
					const values = ['name', 'sku', 'price', 'supplierId', 'zz', '__proto__', 'constructor']
						.flatMap((field) => ODD.map((odd) => oddly(usual, field, odd)))
						.flatMap((values) => [
							{ id: null, values },
							{ id: 'there', values }
						]);
					const strange = [NUL, LONE, '', MANY, 'constructor'].flatMap((odd) => [
						{ id: odd },
						{ names: { supplierId: odd } },
						{ names: oddly({ supplierId: 'x' }, odd, 'x') as Readonly<Record<string, string>> },
						{ id: 'there', unread: [odd] }
					]);
					const rows = [...values, ...strange, {}].map((more, at) =>
						askedOf(at + 1, { ...usual, sku: `S-${at}` }, { own: `new-${at}`, ...more })
					);
					const { checked, answer, said, did } = yield* comparing(files, 'Products', rows);
					expect(checked.map(({ line }) => line)).toEqual(rows.map(({ line }) => line));
					expect(checked.at(-1)?.reason).toBeNull();
					expect(answer.stands).toMatchObject({ how: 'done' });
					expect(answer.done).toBeGreaterThan(1);
					const isBad = ({ reason }: ImportChecked) => reason !== null;
					expect(checked.slice(0, values.length).filter(isBad).length).toBeGreaterThan(200);
					expect(said.map(([, reason]) => reason)).not.toContain(UNREAD);
					expect(did.map(([, reason]) => reason)).not.toContain(UNREAD);
				})
			),
		60_000
	);

	test('a list of references has the ones that a person sees, and no guess finds another', () =>
		run(
			Effect.gen(function* () {
				const { ada, as, lacking, settled } = yield* open;
				yield* ada.CreateSupplier({ id: 's1', name: 'ACME', secret: false });
				yield* ada.CreateSupplier({ id: 's2', name: 'Hidden Ltd', secret: true });
				const set = { name: 'Box', title: { en: 'Box', de: 'Kiste' }, sizes: [] };
				yield* ada.CreateGiftSet({ id: 'box', ...set, supplierIds: ['s1', 's2'] });
				lacking('bo', 'secrets');
				const bo = yield* as('bo');
				const details = settled(
					Effect.orDie(bo.GiftSetDetails({ id: 'box' })),
					(it) => it?.record.supplierIds?.length === 1
				);
				expect((yield* details)?.record.supplierIds).toEqual(['s1']);
				const check = (...rows: readonly ImportAsked[]) =>
					bo.PilasterImportCheck({ of: 'GiftSets', rows });
				const guess = (supplierIds: readonly string[]) =>
					askedOf(4, { name: 'Box', supplierIds: [...supplierIds] });
				const met = settled(
					Effect.orDie(check(guess(['s1']))),
					([found]) => found?.how === 'values'
				);
				expect(yield* met).toMatchObject([{ id: 'box' }]);
				const [unread, same, more] = yield* check(
					askedOf(1, {}, { id: 'box', unread: ['supplierIds'] }),
					askedOf(2, { supplierIds: ['s1'] }, { id: 'box' }),
					askedOf(3, { supplierIds: ['s1', 's2'] }, { id: 'box' })
				);
				expect(unread?.record).toEqual({ supplierIds: ['s1'] });
				expect(same).toMatchObject({ values: {}, reason: null, record: { supplierIds: ['s1'] } });
				expect(more?.record).toEqual({ supplierIds: ['s1'] });
				const [right] = yield* check(guess(['s1', 's2']));
				const [wrong] = yield* check(guess(['s1', 's3']));
				expect(right).toMatchObject({ met: [], how: null });
				expect({ ...right, values: {} }).toEqual({ ...wrong, values: {} });
			})
		));

	test(
		'a record that left the sight of a person shows none of its new values while the list is behind',
		() =>
			run(
				Effect.gen(function* () {
					const { ada, as, lacking, settled } = yield* open;
					lacking('bo', 'secrets');
					const bo = yield* as('bo');
					const check = (...rows: readonly ImportAsked[]) =>
						bo.PilasterImportCheck({ of: 'Products', rows });
					const said: ImportChecked[] = [];
					for (const at of Array.from({ length: 15 }).keys()) {
						const id = `mug-${at}`;
						const values = { name: 'Mug', sku: id, price: at };
						yield* ada.CreateProduct({ id, ...values });
						const asked = [askedOf(1, { sku: id }), askedOf(2, {}, { id }), askedOf(3, values)];
						yield* settled(Effect.orDie(check(...asked)), (rows) =>
							rows.every(({ met }) => met.length === 1)
						);
						const changes = { name: 'Zanzibar', secret: true };
						yield* ada.UpdateProduct({ id, revision: 1, changes });
						said.push(...(yield* check(...asked)));
					}
					expect(JSON.stringify(said)).not.toContain('Zanzibar');
					expect(said.filter(({ met, record }) => met.length > 0 || record !== null)).toEqual([]);
				})
			),
		30_000
	);

	test('a value of a wrong kind in a field that may be empty gets the sentence of the other fields', () =>
		run(
			Effect.gen(function* () {
				const { ada } = yield* open;
				const odd: ReadonlyArray<Row['values']> = [
					{ supplierId: 5 },
					{ supplierId: null },
					{ price: null }
				];
				const rows = odd.map((values, at) =>
					askedOf(at + 1, { name: 'Mug', sku: `M-${at}`, price: 1, ...values })
				);
				const checked = yield* ada.PilasterImportCheck({ of: 'Products', rows });
				expect(checked.map(({ reason }) => reason)).toEqual([
					'Supplier: Enter a valid supplier.',
					null,
					'Price: Enter a valid price.'
				]);
			})
		));

	test('a row without a value meets no record', () =>
		run(
			Effect.gen(function* () {
				const { ada, settled } = yield* open;
				yield* ada.CreateProduct({ id: 'mug', name: 'Mug', sku: 'M', price: 1 });
				const check = ada.PilasterImportCheck({
					of: 'Products',
					rows: [
						askedOf(1, {}),
						askedOf(2, { name: '', supplierId: null }),
						askedOf(3, { supplierId: null }),
						askedOf(4, { name: 'Mug' })
					]
				});
				const checked = yield* settled(Effect.orDie(check), (rows) => rows[3]?.how === 'values');
				expect(checked.map(({ id, met }) => [id, met])).toEqual([
					['f1-1', []],
					['f1-2', []],
					['f1-3', []],
					['mug', ['mug']]
				]);
			})
		));
});
