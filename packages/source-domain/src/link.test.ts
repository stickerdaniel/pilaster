import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import type { Scope } from 'effect/Scope';
import { expect, test } from 'vitest';
import { RecordStore } from './store.ts';
import { receiptsOf } from './testing/receipts.ts';
import { openSupplying, type OpenSupplying } from './testing/supplies.ts';

const run = <A, E>(
	scenario: (shop: OpenSupplying) => Effect.Effect<A, E, Scope>,
	options?: Parameters<typeof openSupplying>[0]
) => {
	const opened: Effect.Effect<OpenSupplying, unknown, Scope> = openSupplying(options);
	return Effect.runPromise(Effect.scoped(Effect.flatMap(opened, scenario)));
};

type Client = OpenSupplying['ada'];

const LISTING = {
	search: '',
	filters: {},
	sort: { by: 'id', descending: false },
	take: 25,
	after: null
} as const;

const TIMES = { createdAt: expect.any(Number), changedAt: expect.any(Number) };

const slowTables = Layer.effect(
	RecordStore,
	Effect.map(RecordStore, (store) =>
		RecordStore.of({
			...store,
			table: (shape) =>
				Effect.map(store.table(shape), (opened) => ({
					...opened,
					write: (writes) => Effect.delay(opened.write(writes), '200 millis')
				}))
		})
	)
).pipe(Layer.provide(RecordStore.layerMemory));

const fill = Effect.fn(function* (ada: Client) {
	return receiptsOf(
		yield* Effect.all([
			ada.CreateProduct({ id: 'mug', name: 'Mug' }),
			ada.CreateProduct({ id: 'cap', name: 'Cap' }),
			ada.CreateSupplier({ id: 'acme', name: 'ACME', secret: false }),
			ada.CreateSupplier({ id: 'brio', name: 'Brio', secret: false }),
			ada.CreateSupplier({ id: 'spy', name: 'Spy', secret: true })
		])
	);
});

const linked = (client: Client, atLeast: Parameters<Client['SupplyPage']>[1] = {}) =>
	Effect.map(client.SupplyPage(LISTING, atLeast), ({ entries }) =>
		entries.map(({ record }) => record.id)
	);

test('a person with the right to link and without the right to edit links two suppliers in one commit', () =>
	run(({ ada, as }) =>
		Effect.gen(function* () {
			yield* fill(ada);
			const rob = yield* as('rob');
			const { reply, commits } = yield* rob.AddSupply({
				product: ['mug'],
				supplier: ['acme', 'brio'],
				cost: 12
			});
			expect(reply).toEqual({ ids: ['mug:acme', 'mug:brio'] });
			expect(commits.map(({ stream }) => stream).sort()).toEqual([
				'Product/mug',
				'Supplier/acme',
				'Supplier/brio',
				'Supply/mug:acme',
				'Supply/mug:brio'
			]);
			const page = yield* rob.SupplyPage(LISTING, { atLeast: commits });
			expect(page.entries.map(({ record, labels }) => ({ record, labels }))).toEqual(
				['acme', 'brio'].map((supplier) => ({
					record: {
						id: `mug:${supplier}`,
						product: 'mug',
						supplier,
						cost: 12,
						note: '',
						revision: 1,
						...TIMES
					},
					labels: { product: 'Mug', supplier: supplier === 'acme' ? 'ACME' : 'Brio' }
				}))
			);
		})
	));

test('nobody finds a link whose other side is hidden', () =>
	run(({ ada, as }) =>
		Effect.gen(function* () {
			yield* fill(ada);
			const { commits: atLeast } = yield* ada.AddSupply({
				product: ['mug'],
				supplier: ['acme', 'spy'],
				cost: 12
			});
			const mia = yield* as('mia');
			expect(yield* linked(ada, { atLeast })).toEqual(['mug:acme', 'mug:spy']);
			expect(yield* linked(mia, { atLeast })).toEqual(['mug:acme']);
			expect(yield* mia.SupplyCount({ search: '', filters: {} }, { atLeast })).toBe(1);
			expect(yield* mia.SupplyDetails({ id: 'mug:spy' }, { atLeast })).toBeNull();
			expect(yield* mia.SupplyDetails({ id: 'mug:acme' }, { atLeast })).not.toBeNull();
		})
	));

const refusal = <A, E>(effect: Effect.Effect<A, E>) =>
	Effect.map(Effect.flip(effect), (failure) => JSON.parse(JSON.stringify(failure)) as unknown);
const ANY = { search: '', filters: {} } as const;
const EXPORTED = {
	...ANY,
	sort: { by: 'id', descending: false },
	fields: ['product', 'supplier', 'cost'],
	after: null
} as const;

test('two people link the same pair at once: one link, and a refusal that names the supplier', () =>
	run(({ ada, as }) =>
		Effect.gen(function* () {
			yield* fill(ada);
			const rob = yield* as('rob');
			const asked = { product: ['mug'], supplier: ['brio'], cost: 12 };
			const answers = yield* Effect.all(
				[ada, rob].map((client) => Effect.result(client.AddSupply(asked))),
				{ concurrency: 2 }
			);
			expect(answers.map(({ _tag }) => _tag).sort()).toEqual(['Failure', 'Success']);
			const failure = yield* refusal(
				rob.AddSupply({ ...asked, supplier: ['acme', 'brio'], chosen: 'supplier' })
			);
			expect(failure).toEqual({
				_tag: 'LinkExists',
				chosen: [{ field: 'supplier', id: 'brio', link: 'mug:brio' }]
			});
			const atLeast = answers.flatMap((each) => ('success' in each ? each.success.commits : []));
			expect(yield* linked(ada, { atLeast })).toEqual(['mug:brio']);
		})
	));

test('an archived, a missing and a hidden supplier are refused at the field, with one answer', () =>
	run(({ ada, as }) =>
		Effect.gen(function* () {
			yield* fill(ada);
			yield* ada.ArchiveSupplier({ id: 'brio' });
			const mia = yield* as('mia');
			const answerTo = (id: string) =>
				refusal(mia.AddSupply({ product: ['mug'], supplier: [id], cost: 12, chosen: 'supplier' }));
			for (const id of ['brio', 'nobody', 'spy'])
				expect(yield* answerTo(id)).toEqual({
					_tag: 'ReferenceRefused',
					chosen: [{ field: 'supplier', id }]
				});
			const several = yield* refusal(
				mia.AddSupply({ product: ['mug', 'none'], supplier: ['acme', 'spy', 'brio'], cost: 12 })
			);
			expect(several).toEqual({
				_tag: 'ReferenceRefused',
				chosen: [
					{ field: 'product', id: 'none' },
					{ field: 'supplier', id: 'spy' },
					{ field: 'supplier', id: 'brio' }
				]
			});
			expect(yield* linked(ada)).toEqual([]);
		})
	));

test('a link that a rule hides leaves no trace in the choice, and its answers are those of a missing one', () =>
	run(({ ada, as }) =>
		Effect.gen(function* () {
			const filled = yield* fill(ada);
			const links = receiptsOf(
				yield* Effect.all([
					ada.AddSupply({ product: ['mug'], supplier: ['acme'], cost: 500 }),
					ada.AddSupply({ product: ['mug'], supplier: ['brio'], cost: 50 })
				])
			);
			const atLeast = [...filled, ...links];
			const lea = yield* as('lea');
			const choices = yield* lea.SupplyChoices(
				{ field: 'supplier', search: '', other: 'mug' },
				{ atLeast }
			);
			expect(choices.entries).toEqual([
				{ id: 'acme', label: 'ACME' },
				{ id: 'brio', label: 'Brio', taken: true },
				{ id: 'spy', label: 'Spy' }
			]);
			const answerTo = (id: string) =>
				refusal(lea.AddSupply({ product: ['mug'], supplier: [id], cost: 7, chosen: 'supplier' }));
			expect(JSON.stringify(yield* answerTo('acme'))).toBe(
				JSON.stringify(yield* answerTo('none')).replace('none', 'acme')
			);
			const withBad = (id: string) =>
				refusal(
					lea.AddSupply({ product: ['mug'], supplier: [id], cost: 7000, chosen: 'supplier' })
				);
			expect(JSON.stringify(yield* withBad('acme'))).toBe(
				JSON.stringify(yield* withBad('none')).replace('none', 'acme')
			);
			const missing = { _tag: 'RecordMissing' };
			for (const id of ['mug:acme', 'mug:none', 'nonsense']) {
				expect(yield* refusal(lea.RemoveSupply({ id }))).toEqual(missing);
				expect(yield* refusal(lea.UpdateSupply({ id, revision: 1, changes: { cost: 5 } }))).toEqual(
					missing
				);
				expect(yield* lea.SupplyDetails({ id }, { atLeast })).toBeNull();
			}
			expect(yield* linked(lea, { atLeast })).toEqual(['mug:brio']);
		})
	));

test.each(['mia', 'kai'] as const)(
	'%s, who may not see the supplier, finds no trace of the link',
	(name) =>
		run(({ ada, as }) =>
			Effect.gen(function* () {
				yield* fill(ada);
				const { commits: atLeast } = yield* ada.AddSupply({
					product: ['mug'],
					supplier: ['spy'],
					cost: 12,
					note: 'Quiet'
				});
				const person = yield* as(name);
				const search = { ...LISTING, search: 'quiet' };
				expect((yield* ada.SupplyPage(search, { atLeast })).entries).toHaveLength(1);
				expect((yield* person.SupplyPage(search, { atLeast })).entries).toEqual([]);
				expect(yield* linked(person, { atLeast })).toEqual([]);
				expect(yield* person.SupplyCount(ANY, { atLeast })).toBe(0);
				expect(
					yield* person.SupplyCount({ ...ANY, filters: { supplier: ['spy'] } }, { atLeast })
				).toBe(0);
				expect((yield* person.SupplyTally({ ...ANY, by: 'product' }, { atLeast })).parts).toEqual(
					[]
				);
				expect(yield* person.SupplyDetails({ id: 'mug:spy' }, { atLeast })).toBeNull();
				expect((yield* person.PilasterSearch({ term: 'quiet', only: null })).groups).toEqual([]);
				expect((yield* ada.SupplyExport(EXPORTED, { atLeast })).rows).toHaveLength(1);
				expect((yield* person.SupplyExport(EXPORTED, { atLeast })).rows).toEqual([]);
				expect(yield* refusal(person.RemoveSupply({ id: 'mug:spy' }))).toEqual({
					_tag: 'RecordMissing'
				});
			})
		)
);

test('a person whom an access rule keeps from a field of the link reads the link without it', () =>
	run(({ ada, as }) =>
		Effect.gen(function* () {
			yield* fill(ada);
			const { commits: atLeast } = yield* ada.AddSupply({
				product: ['mug'],
				supplier: ['acme'],
				cost: 12,
				note: 'Quiet'
			});
			const zoe = yield* as('zoe');
			const page = yield* zoe.SupplyPage(LISTING, { atLeast });
			expect(page.entries.map(({ record }) => record.id)).toEqual(['mug:acme']);
			expect(JSON.stringify(page)).not.toContain('Quiet');
			expect(
				yield* refusal(zoe.UpdateSupply({ id: 'mug:acme', revision: 1, changes: { note: 'Loud' } }))
			).toMatchObject({ _tag: 'FieldClosed' });
		})
	));

test('no person opens an earlier state of a link, and its history keeps a hidden field to itself', () =>
	run(({ ada, as }) =>
		Effect.gen(function* () {
			yield* fill(ada);
			yield* ada.AddSupply({ product: ['mug'], supplier: ['acme'], cost: 12, note: 'Quiet' });
			const { commits: atLeast } = yield* ada.UpdateSupply({
				id: 'mug:acme',
				revision: 1,
				changes: { cost: 14, note: 'Loud' }
			});
			const zoe = yield* as('zoe');
			const asked = { id: 'mug:acme', past: 1 };
			const [forAda, forZoe] = [
				yield* ada.SupplyDetails(asked, { atLeast }),
				yield* zoe.SupplyDetails(asked, { atLeast })
			];
			const cost = { field: 'cost', before: 12, after: 14 };
			const note = { field: 'note', before: 'Quiet', after: 'Loud' };
			expect(forAda).toMatchObject({ past: null, history: [{ changes: [cost, note] }, {}] });
			expect(forZoe).toMatchObject({ past: null, history: [{ changes: [cost] }, {}] });
			expect(JSON.stringify(forZoe)).not.toMatch(/Quiet|Loud/);
			for (const entry of [...(forAda?.history ?? []), ...(forZoe?.history ?? [])])
				expect(entry).not.toHaveProperty('opens');
		})
	));

test('a removed link can be made again, its list names it once, and an old form is asked', () =>
	run(({ ada }) =>
		Effect.gen(function* () {
			yield* fill(ada);
			const asked = { product: ['mug'], supplier: ['acme'], cost: 12 };
			yield* ada.AddSupply(asked);
			yield* ada.RemoveSupply({ id: 'mug:acme' });
			expect(yield* refusal(ada.RemoveSupply({ id: 'mug:acme' }))).toEqual({
				_tag: 'RecordMissing'
			});
			const { commits: atLeast } = yield* ada.AddSupply({ ...asked, cost: 14 });
			const { entries } = yield* ada.SupplyPage(
				{ ...LISTING, filters: { product: ['mug'] } },
				{ atLeast }
			);
			expect(entries.map(({ record }) => record)).toEqual([
				{
					id: 'mug:acme',
					product: 'mug',
					supplier: 'acme',
					cost: 14,
					note: '',
					revision: 3,
					...TIMES
				}
			]);
			const late = yield* refusal(
				ada.UpdateSupply({ id: 'mug:acme', revision: 1, changes: { cost: 1 } })
			);
			expect(late).toMatchObject({ _tag: 'ChangedMeanwhile', changes: [{ field: 'cost' }] });
			const { reply, commits } = yield* ada.UpdateSupply({
				id: 'mug:acme',
				revision: 3,
				changes: { cost: 15 }
			});
			expect(reply).toEqual({ record: { id: 'mug:acme', revision: 4 } });
			const found = yield* ada.SupplyDetails({ id: 'mug:acme' }, { atLeast: commits });
			expect(found?.history.map(({ title }) => title)).toEqual([null, 'Added', 'Removed', 'Added']);
		})
	));

test('a person who links a hidden pair anew reads nothing about the people before', () =>
	run(({ ada, as }) =>
		Effect.gen(function* () {
			yield* fill(ada);
			const pair = { product: ['mug'], supplier: ['acme'] };
			const id = 'mug:acme';
			const lea = yield* as('lea');
			yield* ada.AddSupply({ ...pair, cost: 512 });
			yield* ada.UpdateSupply({ id, revision: 1, changes: { cost: 60 } });
			yield* ada.UpdateSupply({ id, revision: 2, changes: { cost: 513 } });
			yield* ada.RemoveSupply({ id });
			yield* lea.AddSupply({ ...pair, cost: 7 });
			const { commits: atLeast } = yield* ada.UpdateSupply({
				id,
				revision: 5,
				changes: { cost: 8 }
			});
			const readBy = (client: Client) =>
				Effect.map(client.SupplyDetails({ id }, { atLeast }), (found) =>
					found?.history.map(({ title, person, changes }) => [title, person, changes.length])
				);
			expect(yield* readBy(lea)).toEqual([
				[null, 'Ada', 1],
				['Added', 'Lea', 0],
				[null, 'Ada', 0]
			]);
			expect(yield* readBy(ada)).toHaveLength(6);
			yield* ada.UpdateSupply({ id, revision: 6, changes: { cost: 600 } });
			const { commits } = yield* ada.UpdateSupply({ id, revision: 7, changes: { cost: 9 } });
			const later = yield* lea.SupplyDetails({ id }, { atLeast: commits });
			expect(later?.history.map(({ person }) => person)).toEqual([
				'Ada',
				'Ada',
				'Ada',
				'Lea',
				'Ada'
			]);
		})
	));

test('the removal of a link is no deletion for good', () =>
	run(({ Products, ProductRecord, Supplies }) =>
		Effect.sync(() => {
			expect(Products.erases).toBe(ProductRecord.Delete);
			expect(Supplies.erases).toBeUndefined();
		})
	));

test('ids with a colon or a percent sign give links of their own', () =>
	run(({ ada }) =>
		Effect.gen(function* () {
			yield* fill(ada);
			const filled = receiptsOf(
				yield* Effect.all([
					...['a', 'a:b', 'a%3Ab'].map((id) => ada.CreateProduct({ id, name: id })),
					...['b:c', 'c'].map((id) => ada.CreateSupplier({ id, name: id, secret: false }))
				])
			);
			const pairs = [
				['a', 'b:c'],
				['a:b', 'c'],
				['a%3Ab', 'c']
			] as const;
			const added = yield* Effect.forEach(pairs, ([product, supplier]) =>
				ada.AddSupply({ product: [product], supplier: [supplier], cost: 1 })
			);
			expect(added.flatMap(({ reply }) => reply.ids)).toEqual(['a:b%3Ac', 'a%3Ab:c', 'a%253Ab:c']);
			const { commits } = yield* ada.RemoveSupply({ id: 'a%3Ab:c' });
			const atLeast = [...filled, ...receiptsOf(added), ...commits];
			expect(yield* linked(ada, { atLeast })).toEqual(['a%253Ab:c', 'a:b%3Ac']);
		})
	));

test('more than 50 pairs at once are refused at the field, and 50 are saved', () =>
	run(({ ada }) =>
		Effect.gen(function* () {
			yield* fill(ada);
			const suppliers = Array.from({ length: 26 }, (_, at) => `s${at}`);
			yield* Effect.forEach(suppliers, (id) => ada.CreateSupplier({ id, name: id, secret: false }));
			const asked = { product: ['mug', 'cap'], supplier: suppliers, cost: 1 };
			expect(yield* refusal(ada.AddSupply(asked))).toMatchObject({
				_tag: 'RecordUnfit',
				problems: [{ fields: ['supplier'] }]
			});
			const { reply } = yield* ada.AddSupply({ ...asked, supplier: suppliers.slice(1) });
			expect(reply.ids).toHaveLength(50);
		})
	));

test('links from another system come with bring, and a second call changes nothing', () =>
	run(({ ada, here, SupplyRecord }) =>
		Effect.gen(function* () {
			yield* fill(ada);
			const links = [
				{ product: 'mug', supplier: 'acme', cost: 12 },
				{ product: 'mug', supplier: 'brio', cost: 13, note: 'Old' }
			];
			yield* here(SupplyRecord.bring(links, { commandId: 'move' }));
			const removed = yield* ada.RemoveSupply({ id: 'mug:acme' });
			yield* here(SupplyRecord.bring(links, { commandId: 'move' }));
			const { commits } = yield* ada.UpdateSupply({
				id: 'mug:brio',
				revision: 1,
				changes: { cost: 14 }
			});
			const atLeast = [...removed.commits, ...commits];
			const { entries } = yield* ada.SupplyPage(LISTING, { atLeast });
			expect(entries.map(({ record }) => record)).toEqual([
				{
					id: 'mug:brio',
					product: 'mug',
					supplier: 'brio',
					cost: 14,
					note: 'Old',
					revision: 2,
					...TIMES
				}
			]);
			const found = yield* ada.SupplyDetails({ id: 'mug:brio' }, { atLeast });
			expect(found?.history.at(-1)).toMatchObject({ title: 'Added', person: 'Import' });
		})
	));

test('both lists show a new link at once after the save of their person', () =>
	run(
		({ sourceOf, ada, Supplies }) =>
			Effect.gen(function* () {
				yield* fill(ada);
				const source = yield* sourceOf('rob');
				yield* source.run(
					Supplies.create,
					{ product: ['mug', 'cap'], supplier: ['acme', 'brio'], cost: 12 },
					{ commandId: 'both' }
				);
				for (const filters of [{ product: ['mug'] }, { supplier: ['acme'] }])
					expect(yield* source.total({ search: '', filters })).toBe(2);
			}),
		{ store: slowTables }
	));
