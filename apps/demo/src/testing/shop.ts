import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Latch from 'effect/Latch';
import * as Layer from 'effect/Layer';
import * as References from 'effect/References';
import * as Schema from 'effect/Schema';
import { ArchiveIcon } from '#repo/components';
import * as Admin from '#repo/core';
import { PanelSource, type PanelSources } from '#repo/core/internal';
import { fieldTypes } from '#repo/fields';
import {
	connect,
	RecordArchived,
	RecordMissing,
	RecordStore,
	snapshotOf
} from '#repo/source-domain';
import { Caller, pagesOf } from '#repo/ui';
import { ActingPerson, carry, holds, MayChangeRooms, MayCreate, MayOpenRooms } from '../acting.ts';
import { GuardsLive, PeopleLive, Sessions } from '../acting-live.ts';
import { personWith } from '../ChoosePerson.ts';
import { Records } from '../records.ts';
import { Tables } from '../tables.ts';
import { besideThePage } from './beside-the-page.ts';
import { withRows } from './rows.ts';

const PEOPLE = {
	office: { id: '1', name: 'Arlo Ashdown', role: 'office', teamIds: [] },
	reception: { id: '10', name: 'Bea Birch', role: 'reception', teamIds: [] }
} as const;
type Role = keyof typeof PEOPLE;

const NOTHING = Effect.succeed(null);

const Supplier = Schema.Struct({
	id: Schema.String,
	name: Schema.String.check(Schema.isNonEmpty()),
	email: Schema.NullOr(Admin.Email()).pipe(Schema.withDecodingDefaultKey(NOTHING))
});

class SupplierMoved extends Domain.Event('SupplierMoved', snapshotOf(Supplier)) {}
class MoveSupplier extends Domain.Command('MoveSupplier', {
	middleware: [ActingPerson, MayChangeRooms],
	input: { id: Schema.String, email: Schema.optionalKey(Schema.NullOr(Schema.String)) },
	events: [SupplierMoved],
	rejects: [RecordMissing, RecordArchived]
}) {}

class SupplierRecord extends Records.Aggregate('Supplier', {
	schema: Supplier,
	right: MayCreate,
	deletes: MayChangeRooms,
	commands: [MoveSupplier],
	decide: { MoveSupplier: (_, { email = null }) => ({ email }) }
}) {}

class Move extends Admin.Action('Move', {
	command: MoveSupplier,
	right: MayChangeRooms,
	on: SupplierRecord.schema,
	title: 'Move',
	given: { id: 'id' }
}) {}

class Suppliers extends Records.Resource('Suppliers', {
	from: SupplierRecord,
	right: MayOpenRooms,
	title: 'name',
	update: Move,
	imports: { right: MayCreate, by: 'name' }
}) {}

const Product = Schema.Struct({
	id: Schema.String,
	name: Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(60)),
	sku: Schema.String.check(Schema.isNonEmpty()).annotate({ title: 'SKU' }),
	price: Admin.Money('EUR').check(Schema.isGreaterThanOrEqualTo(0)),
	supplierId: Schema.String.pipe(Admin.refersTo(() => SupplierRecord.schema)),
	size: Schema.NullOr(Schema.String).pipe(Schema.withDecodingDefaultKey(NOTHING)),
	addedOn: Schema.NullOr(Schema.String.annotate({ admin: { kind: 'date' } })).pipe(
		Schema.withDecodingDefaultKey(NOTHING)
	),
	soldAt: Schema.NullOr(Schema.Int.annotate({ admin: { kind: 'dateTime' } })).pipe(
		Schema.withDecodingDefaultKey(NOTHING)
	),
	contact: Schema.NullOr(Schema.String).pipe(Schema.withDecodingDefaultKey(NOTHING)),
	reason: Schema.NullOr(Schema.String.annotate({ title: 'Reason' })).pipe(
		Schema.withDecodingDefaultKey(NOTHING)
	),
	state: Admin.Choice({ stocked: 'In stock', ordered: 'Ordered', ended: 'Ended' }).pipe(
		Schema.withDecodingDefaultKey(Effect.succeed('stocked' as const))
	)
});

class ProductRecord extends Records.Aggregate('Product', {
	schema: Product,
	right: MayCreate,
	deletes: MayChangeRooms
}) {}

class Products extends Records.Resource('Products', {
	from: ProductRecord,
	right: MayOpenRooms,
	title: 'name',
	search: ['name', 'sku'],
	filters: ['soldAt'],
	sorts: ['name'],
	list: ['name', 'sku', 'price', 'supplierId', 'size', 'addedOn', 'soldAt', 'state'],
	onMany: ['Archive'],
	exports: MayOpenRooms,
	imports: { right: MayChangeRooms, by: 'sku' }
}) {}

const Label = Schema.Struct({ id: Schema.String, text: Schema.String.check(Schema.isNonEmpty()) });
class LabelRecord extends Records.Aggregate('Label', { schema: Label, right: MayCreate }) {}
class Labels extends Records.Resource('Labels', {
	from: LabelRecord,
	right: MayOpenRooms,
	title: 'text',
	imports: MayChangeRooms
}) {}

const Pot = Schema.Struct({
	id: Schema.String,
	name: Schema.String.check(Schema.isNonEmpty()),
	address: Schema.NullOr(Admin.Address()).pipe(Schema.withDecodingDefaultKey(NOTHING)),
	margin: Schema.Number
});
class PotRecord extends Records.Aggregate('Pot', {
	schema: Pot,
	right: MayCreate,
	access: { margin: { hidden: ({ person }) => person.id === PEOPLE.office.id } }
}) {}
class Pots extends Records.Resource('Pots', {
	from: PotRecord,
	right: MayOpenRooms,
	title: 'name',
	imports: MayChangeRooms
}) {}

const resources = Records.all(Products, Suppliers, Labels, Pots);
class LastPrice extends Admin.Metric('LastPrice', {
	of: Products,
	last: 'price',
	period: 'soldAt'
}) {}
class EachPrice extends Admin.Metric('EachPrice', {
	of: Products,
	title: 'Price of each sale',
	last: 'price',
	trend: 'soldAt'
}) {}

class Shop extends Domain.Model('Shop', resources) {}
class ShopApi extends Domain.Api('ShopApi', { model: Shop }) {}
class ShopAdmin extends Admin.Panel('ShopAdmin', {
	serves: ShopApi,
	resources: [Products, Suppliers, Labels, Pots],
	leftOut: [SupplierRecord.Update],
	cards: [
		{
			onRecordsOf: Suppliers,
			through: 'supplierId',
			metrics: [LastPrice, EachPrice],
			startsWith: 'today'
		}
	]
}) {}

const sold = { of: Products, period: 'soldAt', better: 'more' } as const;
class Income extends Admin.Metric('Income', { ...sold, sum: 'price', goal: 1_300_000 }) {}
class Sold extends Admin.Metric('Sold', { ...sold, title: 'Products sold' }) {}
class MeanPrice extends Admin.Metric('MeanPrice', {
	...sold,
	title: 'Average price',
	average: 'price'
}) {}
class IncomePerDay extends Admin.Metric('IncomePerDay', {
	...sold,
	title: 'Income over time',
	sum: 'price',
	trend: true
}) {}
const metrics = [Income, Sold, MeanPrice, IncomePerDay] as const;

class SalesAdmin extends Admin.Panel('SalesAdmin', {
	serves: ShopApi,
	resources: [Products, Suppliers, Labels, Pots],
	leftOut: [SupplierRecord.Update],
	dashboards: [class extends Admin.Dashboard('Sales', { metrics, startsWith: 'last 30 days' }) {}],
	cards: [
		{ besideListOf: Products, metrics },
		{ onRecordsOf: Suppliers, through: 'supplierId', metrics }
	]
}) {}

const shop = connect(ShopApi);

const server = resources.guards.pipe(
	Layer.provideMerge(Shop.layer(resources.layer)),
	Layer.provide(Domain.InMemory),
	Layer.provide(PeopleLive),
	Layer.provideMerge(GuardsLive),
	Layer.provideMerge(Layer.mergeAll(Tables.layer, Sessions.layer)),
	Layer.provideMerge(RecordStore.layerMemory)
);

export const openShop = Effect.gen(function* () {
	const services = yield* Layer.build(server).pipe(
		Effect.provideService(References.MinimumLogLevel, 'Warn')
	);
	const { persons } = yield* Effect.provide(Tables, services);
	let seq = 0;
	const rank = Effect.fn(function* (role: Role, now: Role) {
		const row = { ...PEOPLE[role], role: PEOPLE[now].role };
		yield* persons.write([{ id: row.id, row, stream: 'script', seq: (seq += 1) }]);
	});
	yield* Effect.forEach(Object.keys(PEOPLE) as readonly Role[], (role) => rank(role, role));
	const line = yield* Latch.make(true);
	const inProcess = besideThePage(ShopApi, services);
	const client = withRows(
		yield* Effect.provide(
			ShopApi.clientInProcess,
			Layer.merge(
				Layer.succeedContext(services),
				carry(Effect.succeed(`${PEOPLE.office.id}:script`))
			)
		),
		ShopApi,
		services
	);
	const asCaller = Layer.unwrap(
		Effect.map(Caller, ({ token }) =>
			inProcess.pipe(Layer.provide(carry(Effect.andThen(Latch.await(line), token))))
		)
	);
	const gates = {
		check: Latch.makeUnsafe(true),
		start: Latch.makeUnsafe(true),
		give: Latch.makeUnsafe(true)
	};
	const behind = ({ imports, ...sources }: PanelSources): PanelSources => ({
		...sources,
		...(imports && {
			imports: {
				...imports,
				check: (...asked) => Effect.andThen(Latch.await(gates.check), imports.check(...asked)),
				start: (...asked) => Effect.andThen(Latch.await(gates.start), imports.start(...asked)),
				give: (...asked) => Effect.andThen(Latch.await(gates.give), imports.give(...asked))
			}
		})
	});
	const sources = shop
		.sources(Products, Suppliers, Labels, Pots)
		.pipe(Layer.provide(shop.layer), Layer.provide(asCaller));
	const about = {
		title: 'Shop',
		logo: ArchiveIcon,
		fieldTypes,
		sources: Layer.effect(PanelSource, Effect.map(PanelSource, behind)).pipe(
			Layer.provideMerge(sources)
		),
		person: personWith,
		holds,
		account: ({ name }: { readonly name: string }) => ({ name, detail: 'Shop' })
	};
	return {
		client,
		views: pagesOf(ShopAdmin, about),
		sales: pagesOf(SalesAdmin, about),
		rank,
		line,
		gates
	};
});
