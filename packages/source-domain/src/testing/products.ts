import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as References from 'effect/References';
import * as Schema from 'effect/Schema';
import * as Admin from '#repo/core/internal';
import {
	connect,
	FieldClosed,
	RecordMissing,
	RecordStore,
	RecordUnfit,
	ReferenceRefused,
	snapshotOf
} from '../index.ts';
import {
	carry,
	guardsLive,
	MayBorrow,
	MaySeeShelves,
	Records,
	SignedIn,
	type PersonId
} from './workshop.ts';

const Languages = Admin.Languages({ en: 'English', de: 'German' });

const Mill = Schema.Struct({ id: Schema.String, name: Schema.String, secret: Schema.Boolean });
class MillRecord extends Records.Aggregate('Mill', {
	schema: Mill,
	right: MayBorrow,
	sees: ({ id }) => (id === 'ada' ? {} : { secret: false })
}) {}
class Mills extends Records.Resource('Mills', {
	from: MillRecord,
	right: MayBorrow,
	title: 'name'
}) {}

const Size = Schema.Struct({
	id: Schema.String,
	name: Schema.String.check(Schema.isNonEmpty({ message: 'Name the size.' })),
	price: Schema.NullOr(Admin.Money('EUR')),
	cost: Schema.NullOr(Admin.Money('EUR')),
	note: Languages.text(Schema.String),
	millId: Schema.NullOr(Schema.String.pipe(Admin.refersTo(() => MillRecord.schema)))
}).check(
	Schema.makeFilter(({ price, cost }) =>
		price !== null && cost !== null && price < cost
			? { path: ['price'], issue: 'Ask at least the cost.' }
			: undefined
	)
);

const Product = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	sizes: Admin.Parts(Size, { title: 'name', most: 200 }),
	labels: Admin.Parts(Schema.Struct({ id: Schema.String, text: Schema.String }), {
		title: 'text',
		most: 3
	})
}).check(
	Schema.makeFilter(({ sizes }) => {
		const index = sizes.findIndex(({ price }) => price === 13);
		return index < 0
			? undefined
			: { path: ['sizes', index, 'price'], issue: 'No size costs 13 euros.' };
	})
);

class ProductStocked extends Domain.Event('ProductStocked', snapshotOf(Product)) {}
class StockProduct extends Domain.Command('StockProduct', {
	middleware: [SignedIn, MayBorrow],
	input: { id: Schema.String, ...Admin.changesOf({ sizes: Product.fields.sizes }) },
	events: [ProductStocked],
	rejects: [RecordMissing, FieldClosed, RecordUnfit, ReferenceRefused]
}) {}

class ProductRecord extends Records.Aggregate('Product', {
	schema: Product,
	right: MayBorrow,
	access: {
		sizes: {
			hidden: ({ person }) => person.role === 'guest',
			readOnly: ({ values }) => values.name === 'Sealed'
		}
	},
	commands: [StockProduct],
	decide: { StockProduct: ({ sizes }, change) => ({ sizes: change.sizes ?? sizes }) }
}) {}
class Products extends Records.Resource('Products', {
	from: ProductRecord,
	right: { list: MayBorrow, record: MaySeeShelves },
	title: 'name',
	search: ['name'],
	filters: ['name']
}) {}

const resources = Records.all(Products, Mills);
class Shop extends Domain.Model('Shop', resources) {}
class ShopApi extends Domain.Api('ShopApi', { model: Shop }) {}
const shop = connect(ShopApi);

export const openProducts = Effect.fn(function* (
	store: Layer.Layer<RecordStore> = RecordStore.layerMemory
) {
	const context = yield* Layer.build(
		resources.guards.pipe(
			Layer.provideMerge(Shop.layer(resources.layer)),
			Layer.provide(Domain.InMemory),
			Layer.provideMerge(Layer.merge(store, guardsLive))
		)
	).pipe(Effect.provideService(References.MinimumLogLevel, 'Warn'));
	const as = (person: PersonId) =>
		Effect.gen(function* () {
			const client = yield* Effect.provide(ShopApi.clientInProcess, carry(person));
			const sources = yield* Layer.build(
				shop.layer.pipe(Layer.provide(ShopApi.layerClientInProcess), Layer.provide(carry(person)))
			);
			const products = yield* Effect.provide(shop.source(Products), sources);
			return { client, products };
		}).pipe(Effect.provideContext(context));
	const [ada, bo, gil, pia] = yield* Effect.all([as('ada'), as('bo'), as('gil'), as('pia')]);
	return { ada, bo, gil, pia };
});
export type Session = Effect.Success<ReturnType<typeof openProducts>>['ada'];
