import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Layer from 'effect/Layer';
import * as Schema from 'effect/Schema';
import * as Scope from 'effect/Scope';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { Money, refersTo } from '#repo/core/internal';
import { RecordStore } from './store.ts';
import { startPostgres } from './testing/postgres.ts';
import { carry, guardsLive, MayBorrow, MaySeeShelves, Records } from './testing/workshop.ts';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;
const MIDNIGHT_IN_KATHMANDU = Date.parse('2026-06-10T00:00:00+05:45');
const DAY_WITH_23_HOURS = Date.parse('2026-03-29T12:00:00+02:00');

const scope = Scope.makeUnsafe();
const run = <A, E>(effect: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.provideService(effect, Scope.Scope, scope));

let postgres: Effect.Success<typeof startPostgres>;
beforeAll(async () => {
	postgres = await run(startPostgres);
}, 120_000);
afterAll(() => run(Scope.close(scope, Exit.void)));

beforeEach(() => {
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.setSystemTime(MIDNIGHT_IN_KATHMANDU);
});
afterEach(() => void vi.useRealTimers());

const STORES = {
	memory: Effect.succeed(RecordStore.layerMemory),
	Postgres: Effect.suspend(() => Effect.map(postgres.emptyDatabase, ({ store }) => store))
};

const Supplier = Schema.Struct({ id: Schema.String, closed: Schema.Boolean });
class SupplierRecord extends Records.Aggregate('Supplier', {
	schema: Supplier,
	right: MayBorrow,
	sees: ({ role }) => (role === 'staff' ? {} : { closed: false })
}) {}
class Suppliers extends Records.Resource('Suppliers', {
	from: SupplierRecord,
	right: MayBorrow,
	title: 'id'
}) {}

const Supplied = Schema.String.pipe(refersTo(() => SupplierRecord.schema));
const ProductFields = Schema.Struct({
	id: Schema.String,
	supplierId: Schema.NullOr(Supplied),
	makerId: Schema.NullOr(Supplied),
	sellerIds: Schema.Array(Supplied),
	secret: Schema.Boolean,
	price: Schema.NullOr(Money('EUR')),
	at: Schema.Int.annotate({ admin: { kind: 'dateTime' } }),
	paidAt: Schema.Int.annotate({ admin: { kind: 'dateTime' } })
});
class ProductRecord extends Records.Aggregate('Product', {
	schema: ProductFields,
	right: MayBorrow,
	sees: ({ role }) => (role === 'staff' ? {} : { secret: false }),
	access: {
		makerId: { hidden: ({ person }) => person.role === 'guest' },
		paidAt: { hidden: ({ person }) => person.role === 'guest' }
	}
}) {}
class Products extends Records.Resource('Products', {
	from: ProductRecord,
	right: { list: MayBorrow, record: MaySeeShelves },
	title: 'id',
	filters: ['secret', 'at', 'paidAt']
}) {}

const resources = Records.all(Suppliers, Products);
class Shop extends Domain.Model('Shop', resources) {}
class ShopApi extends Domain.Api('ShopApi', { model: Shop }) {}

const openShop = Effect.fn(function* (store: Layer.Layer<RecordStore>) {
	const context = yield* Layer.build(
		resources.guards.pipe(
			Layer.provideMerge(Shop.layer(resources.layer)),
			Layer.provide(Domain.InMemory),
			Layer.provideMerge(Layer.merge(store, guardsLive))
		)
	);
	const as = (person: 'ada' | 'gil' | 'pia') =>
		ShopApi.clientInProcess.pipe(Effect.provide(carry(person)), Effect.provide(context));
	return { ada: yield* as('ada'), gil: yield* as('gil'), pia: yield* as('pia') };
});

type Client = Effect.Success<ReturnType<typeof openShop>>['ada'];
type Product = (typeof ProductRecord)['schema']['Type'];

const stock = Effect.fn(function* (
	client: Client,
	suppliers: Readonly<Record<string, { readonly closed: boolean }>>,
	products: ReadonlyArray<Partial<Product>>
) {
	const opened = yield* Effect.forEach(Object.entries(suppliers), ([id, supplier]) =>
		client.CreateSupplier({ id, ...supplier })
	);
	const made = yield* Effect.forEach(products, (product, index) =>
		client.CreateProduct({
			id: `p-${index}`,
			supplierId: 'oak',
			makerId: null,
			sellerIds: [],
			secret: false,
			price: null,
			at: Date.now(),
			paidAt: Date.now(),
			...product
		})
	);
	const atLeast = [...opened, ...made].flatMap(({ commits }) => commits);
	yield* client.ProductCount({ search: '', filters: {} }, { atLeast });
});

const week = { search: '', filters: { at: ['last 7 days'] }, by: null } as const;
const rows = (...ids: readonly string[]) =>
	({ ...week, each: { through: 'supplierId', by: 'at', ids } }) as const;
const always = (...ids: readonly string[]) =>
	({ search: '', filters: {}, by: null, each: { through: 'supplierId', ids } }) as const;
const listed = (client: Client, supplier: string) =>
	client.ProductCount({
		search: '',
		filters: { at: ['last 7 days'], supplierId: [supplier] }
	});

const OPEN = { closed: false };
const NONE = [0, 0, 0, 0, 0, 0, 0];

describe.each(Object.keys(STORES) as ReadonlyArray<keyof typeof STORES>)('%s', (kind) => {
	const opened = Effect.suspend(() => Effect.flatMap(STORES[kind], openShop));

	test.each([
		['midnight in Kathmandu', MIDNIGHT_IN_KATHMANDU],
		['a day with 23 hours', DAY_WITH_23_HOURS]
	])('at %s each row has the number that its list shows, in seven steps', (_, now) =>
		run(
			Effect.gen(function* () {
				vi.setSystemTime(now);
				const { ada } = yield* opened;
				const ages = [WEEK, WEEK - 1, 6 * DAY + 1, 6 * DAY, 2 * DAY + 1, DAY, HOUR, 0, -1];
				yield* stock(ada, { oak: OPEN, elm: OPEN, ash: OPEN }, [
					...ages.map((age) => ({ at: now - age })),
					{ supplierId: 'elm', at: now - 3 * DAY },
					{ supplierId: null, at: now }
				]);
				const { count, each = [] } = yield* ada.ProductTally(rows('elm', 'ash', 'oak'));
				expect(each).toEqual([
					{ id: 'elm', now: 1, steps: [0, 0, 0, 0, 1, 0, 0] },
					{ id: 'ash', now: 0, steps: NONE },
					{ id: 'oak', now: 7, steps: [2, 1, 0, 0, 1, 0, 3] }
				]);
				expect(count).toBe(8);
				for (const { id, now } of each) expect(yield* listed(ada, id)).toBe(now);
			})
		)
	);

	test('without days a row has the number and the sum of its list, also of times long ago', () =>
		run(
			Effect.gen(function* () {
				const { ada, gil } = yield* opened;
				yield* stock(ada, { oak: OPEN, elm: OPEN, ash: OPEN }, [
					{ price: 0.1, at: Date.now() - 400 * DAY },
					{ price: 0.2, at: Date.now() + DAY },
					{ price: null },
					{ price: 7, secret: true },
					{ supplierId: 'elm', price: 5 }
				]);
				const asked = always('elm', 'ash', 'oak');
				const of = (client: Client, sum?: 'price') =>
					Effect.map(
						client.ProductTally({ ...asked, ...(sum && { sum }) }),
						({ each = [] }) => each
					);
				expect(yield* of(ada)).toEqual([
					{ id: 'elm', now: 1, steps: [] },
					{ id: 'ash', now: 0, steps: [] },
					{ id: 'oak', now: 4, steps: [] }
				]);
				expect((yield* of(ada, 'price')).map(({ now }) => now)).toEqual([5, 0, 7.3]);
				expect((yield* of(gil)).map(({ now }) => now)).toEqual([1, 0, 3]);
				expect((yield* of(gil, 'price')).map(({ now }) => now)).toEqual([5, 0, 0.3]);
			})
		));

	test('an archived record counts in a row exactly where the card of the metric counts it', () =>
		run(
			Effect.gen(function* () {
				const { ada } = yield* opened;
				yield* stock(ada, { oak: OPEN }, [{}, {}, {}]);
				const { commits } = yield* ada.ArchiveProduct({ id: 'p-0' });
				yield* ada.ProductCount({ search: '', filters: {} }, { atLeast: commits });
				const bothWith = Effect.fn(function* (filters: { readonly archived?: boolean[] }) {
					const card = yield* ada.ProductTally({ search: '', filters, by: null });
					const { each = [] } = yield* ada.ProductTally({ ...always('oak'), filters });
					return [card.count, each[0]?.now];
				});
				expect(yield* bothWith({})).toEqual([2, 2]);
				expect(yield* bothWith({ archived: [true] })).toEqual([1, 1]);
				expect(yield* bothWith({ archived: [false, true] })).toEqual([3, 3]);
			})
		));

	test('a sum has the amount of each step and leaves out the empty values', () =>
		run(
			Effect.gen(function* () {
				const { ada } = yield* opened;
				const now = Date.now();
				yield* stock(ada, { oak: OPEN }, [
					{ price: 0.1 },
					{ price: 0.2 },
					{ price: null, at: now - DAY - 1 },
					{ price: 7, at: now - 6 * DAY - 1 }
				]);
				const { each } = yield* ada.ProductTally({ ...rows('oak'), sum: 'price' });
				expect(each).toEqual([{ id: 'oak', now: 7.3, steps: [7, 0, 0, 0, 0, 0, 0.3] }]);
			})
		));

	test('a person gets the same zeros for hidden records, a hidden row and a row that is not there', () =>
		run(
			Effect.gen(function* () {
				const { ada, gil } = yield* opened;
				yield* stock(ada, { oak: OPEN, elm: OPEN, vault: { closed: true } }, [
					{ secret: true },
					{ secret: false },
					{ supplierId: 'elm', secret: true },
					{ supplierId: 'vault' }
				]);
				const asked = rows('oak', 'elm', 'vault', 'nobody');
				const sumsFor = (client: Client) =>
					Effect.map(client.ProductTally(asked), ({ each = [] }) => each.map(({ now }) => now));
				expect(yield* sumsFor(ada)).toEqual([2, 1, 1, 0]);
				const seen = yield* gil.ProductTally(asked);
				expect(seen).toEqual({
					count: 1,
					before: null,
					parts: [],
					each: [
						{ id: 'oak', now: 1, steps: [0, 0, 0, 0, 0, 0, 1] },
						...['elm', 'vault', 'nobody'].map((id) => ({ id, now: 0, steps: NONE }))
					]
				});
				expect(yield* listed(gil, 'oak')).toBe(1);
			})
		));

	test('the filters of the question narrow each row, also one by the rows themselves', () =>
		run(
			Effect.gen(function* () {
				const { ada } = yield* opened;
				yield* stock(ada, { oak: OPEN, elm: OPEN }, [
					{ secret: true },
					{},
					{ supplierId: 'elm', secret: true }
				]);
				const sumsWith = (filters: object) =>
					Effect.map(
						ada.ProductTally({
							...rows('oak', 'elm'),
							filters: { ...week.filters, ...filters }
						}),
						({ each = [] }) => each.map(({ now }) => now)
					);
				expect(yield* sumsWith({ secret: [true] })).toEqual([1, 1]);
				expect(yield* sumsWith({ supplierId: ['elm'] })).toEqual([0, 1]);
			})
		));
});

test.each([
	['relation', 'makerId', { through: 'makerId' }],
	['relation of a number without days', 'makerId', { through: 'makerId', by: undefined }],
	['time', 'paidAt', { by: 'paidAt' }]
] as const)('a %s that is hidden from a person counts nothing for them', (_, field, hidden) =>
	run(
		Effect.gen(function* () {
			const { ada, gil } = yield* openShop(RecordStore.layerMemory);
			yield* stock(ada, { oak: OPEN }, [{ makerId: 'oak' }]);
			const { by, ...each } = { ...rows('oak').each, ...hidden };
			const asked = { ...week, each: { ...each, ...(by && { by }) } };
			expect((yield* ada.ProductTally(asked)).each?.[0]?.now).toBe(1);
			expect(yield* Effect.flip(Effect.asVoid(gil.ProductTally(asked)))).toMatchObject({
				_tag: 'FieldUnseen',
				field
			});
		})
	)
);

test('the right to the list alone counts all records and none for a row', () =>
	run(
		Effect.gen(function* () {
			const { ada, pia } = yield* openShop(RecordStore.layerMemory);
			yield* stock(ada, { oak: OPEN }, [{}]);
			expect(yield* pia.ProductCount({ search: '', filters: {} })).toBe(1);
			expect(yield* Effect.flip(Effect.asVoid(pia.ProductTally(rows('oak'))))).toMatchObject({
				_tag: 'NotAllowed'
			});
			expect(yield* Effect.flip(listed(pia, 'oak'))).toMatchObject({ _tag: 'FieldUnseen' });
		})
	));

test('a query takes the rows of one page of an export, through a field with one reference', () =>
	run(
		Effect.gen(function* () {
			const { ada } = yield* openShop(RecordStore.layerMemory);
			const refusalOf = (each: object) =>
				Effect.map(
					Effect.flip(
						Effect.sandbox(
							ada.ProductTally({ ...week, each: { ...rows('oak').each, ...each } } as never)
						)
					),
					String
				);
			const ids = Array.from({ length: 1001 }, (_, index) => `s-${index}`);
			expect(yield* refusalOf({ ids })).toContain('at ["input"]["each"]["ids"]');
			for (const through of ['sellerIds', 'price'])
				expect(yield* refusalOf({ through })).toContain('at ["input"]["each"]["through"]');
		})
	));
