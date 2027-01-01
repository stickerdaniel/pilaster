import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Latch from 'effect/Latch';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import * as KeyValueStore from 'effect/persistence/KeyValueStore';
import * as References from 'effect/References';
import * as Schema from 'effect/Schema';
import * as Admin from '#repo/core';
import { fieldTypes } from '#repo/fields';
import {
	connect,
	RecordArchived,
	RecordMissing,
	RecordStore,
	snapshotOf
} from '#repo/source-domain';
import { Caller, pagesOf, queriesOf } from '#repo/ui';
import {
	ActingPerson,
	carry,
	CurrentPerson,
	holds,
	MayChangeRooms,
	MayOpenRooms
} from '../acting.ts';
import { GuardsLive, Sessions } from '../acting-live.ts';
import { personWith } from '../ChoosePerson.ts';
import { Records } from '../records.ts';
import { Tables } from '../tables.ts';
import { besideThePage } from './beside-the-page.ts';
import { visit } from './app.ts';
import { withRows } from './rows.ts';

const PEOPLE = {
	office: personWith('1'),
	reception: personWith('10'),
	caretaker: personWith('26'),
	member: personWith('3')
};
type Role = keyof typeof PEOPLE;

const Named = { id: Schema.String, name: Schema.String };

class SupplierRecord extends Records.Aggregate('Supplier', {
	schema: Schema.Struct(Named),
	right: ActingPerson,
	deletes: MayChangeRooms
}) {}
class Suppliers extends Records.Resource('Suppliers', {
	from: SupplierRecord,
	right: ActingPerson,
	title: 'name',
	onMany: ['Archive', 'Restore', 'Delete']
}) {}

class MakerRecord extends Records.Aggregate('Maker', {
	schema: Schema.Struct(Named),
	right: ActingPerson
}) {}
class Makers extends Records.Resource('Makers', {
	from: MakerRecord,
	right: ActingPerson,
	title: 'name'
}) {}

class DepotRecord extends Records.Aggregate('Depot', {
	schema: Schema.Struct(Named),
	right: ActingPerson
}) {}
class Depots extends Records.Resource('Depots', {
	from: DepotRecord,
	right: ActingPerson,
	title: 'name'
}) {}

class CarrierRecord extends Records.Aggregate('Carrier', {
	schema: Schema.Struct(Named),
	right: ActingPerson
}) {}
class Carriers extends Records.Resource('Carriers', {
	from: CarrierRecord,
	right: ActingPerson,
	title: 'name'
}) {}

class HarbourRecord extends Records.Aggregate('Harbour', {
	schema: Schema.Struct(Named),
	right: ActingPerson
}) {}
class Harbours extends Records.Resource('Harbours', {
	from: HarbourRecord,
	right: ActingPerson,
	title: 'name'
}) {}

const toSupplier = Schema.String.pipe(Admin.refersTo(() => SupplierRecord.schema));

const Variant = Schema.Struct({
	...Named,
	makerId: Schema.String.pipe(Admin.refersTo(() => MakerRecord.schema))
});

const Product = Schema.Struct({
	...Named,
	supplierId: Schema.NullOr(toSupplier),
	backupId: Schema.NullOr(toSupplier.annotate({ title: 'Backup supplier' })),
	state: Admin.Choice({ stocked: 'In stock', ordered: 'Ordered', ended: 'Ended' }),
	secret: Schema.Boolean,
	variants: Admin.Parts(Variant, { title: 'name' })
});
class ProductRecord extends Records.Aggregate('Product', {
	schema: Product,
	right: MayOpenRooms,
	sees: ({ role }) => (role === 'reception' ? { secret: false } : {}),
	access: {
		supplierId: { hidden: ({ person }) => person.role === 'caretaker' },
		state: { hidden: ({ person }) => person.role === 'reception' }
	}
}) {}
class OnOrder extends Records.Lens('OnOrder', {
	from: ProductRecord,
	title: 'On order',
	right: MayOpenRooms,
	where: () => ({ state: 'ordered' }),
	list: ['name']
}) {}
class Products extends Records.Resource('Products', {
	from: ProductRecord,
	right: MayOpenRooms,
	title: 'name',
	lenses: [OnOrder],
	exports: MayOpenRooms,
	filters: ['state'],
	open: { state: ['stocked', 'ordered'] }
}) {}

const Bundle = Schema.Struct({ ...Named, supplierIds: Schema.Array(toSupplier) });
class BundleRecord extends Records.Aggregate('Bundle', {
	schema: Bundle,
	right: ActingPerson
}) {}
class Bundles extends Records.Resource('Bundles', {
	from: BundleRecord,
	right: ActingPerson,
	title: 'name'
}) {}

const Clerk = Schema.Struct(Named);
class ClerkRetired extends Domain.Event('ClerkRetired', snapshotOf(Clerk)) {}
class ClerkDismissed extends Domain.Event('ClerkDismissed', snapshotOf(Clerk)) {}
class RetireClerk extends Domain.Command('RetireClerk', {
	middleware: [ActingPerson],
	input: { id: Schema.String },
	events: [ClerkRetired],
	rejects: [RecordMissing, RecordArchived]
}) {}
class DismissClerk extends Domain.Command('DismissClerk', {
	middleware: [ActingPerson],
	input: { id: Schema.String, reason: Schema.String },
	events: [ClerkDismissed],
	rejects: [RecordMissing, RecordArchived]
}) {}
class ClerkRecord extends Records.Aggregate('Clerk', {
	schema: Clerk,
	right: ActingPerson,
	commands: [RetireClerk, DismissClerk],
	decide: {
		RetireClerk: () => ({ archived: true }),
		DismissClerk: () => ({ archived: true })
	}
}) {}
class Retire extends Admin.Action('Retire', {
	command: RetireClerk,
	right: ActingPerson,
	on: ClerkRecord.schema,
	title: 'Retire',
	ask: false,
	done: 'retired',
	given: { id: 'id' },
	when: { archived: [false] },
	removes: true
}) {}
class Dismiss extends Admin.Action('Dismiss', {
	command: DismissClerk,
	right: ActingPerson,
	on: ClerkRecord.schema,
	title: 'Dismiss',
	many: true,
	given: { id: 'id' },
	when: { archived: [false] },
	removes: true
}) {}
class Clerks extends Records.Resource('Clerks', {
	from: ClerkRecord,
	right: ActingPerson,
	title: 'name',
	actions: [Retire, Dismiss]
}) {}

const toClerk = Schema.String.pipe(Admin.refersTo(() => ClerkRecord.schema));
const Ticket = Schema.Struct({
	...Named,
	reporterId: toClerk.annotate({ title: 'Reporter' }),
	resolverId: Schema.NullOr(toClerk.annotate({ title: 'Resolver' }))
});
class TicketRecord extends Records.Aggregate('Ticket', {
	schema: Ticket,
	right: ActingPerson
}) {}
class Tickets extends Records.Resource('Tickets', {
	from: TicketRecord,
	right: ActingPerson,
	title: 'name',
	filters: ['resolverId'],
	open: { resolverId: [null] }
}) {}

class CourierRecord extends Records.Aggregate('Courier', {
	schema: Schema.Struct(Named),
	right: ActingPerson,
	deletes: MayChangeRooms
}) {}
class Couriers extends Records.Resource('Couriers', {
	from: CourierRecord,
	right: ActingPerson,
	title: 'name',
	onMany: ['Archive', 'Restore', 'Delete']
}) {}

const Zone = Schema.Struct({ ...Named, secret: Schema.Boolean });
class ZoneRecord extends Records.Aggregate('Zone', {
	schema: Zone,
	right: ActingPerson,
	sees: ({ role }) => (role === 'reception' ? { secret: false } : {})
}) {}
class Zones extends Records.Resource('Zones', {
	from: ZoneRecord,
	right: { list: ActingPerson, record: MayOpenRooms },
	title: 'name'
}) {}

const toZone = Schema.String.pipe(Admin.refersTo(() => ZoneRecord.schema));
const Tour = Schema.Struct({
	courier: Schema.String.pipe(Admin.refersTo(() => CourierRecord.schema)),
	zone: toZone,
	state: Admin.Choice({ running: 'Running', ended: 'Ended' })
});
class TourRecord extends Records.Link('Tour', {
	schema: Tour,
	between: ['courier', 'zone'],
	right: ActingPerson
}) {}
class Tours extends Records.Resource('Tours', {
	from: TourRecord,
	right: ActingPerson,
	filters: ['state'],
	open: { state: ['running'] }
}) {}

const Border = Schema.Struct({ zone: toZone, neighbour: toZone });
class BorderRecord extends Records.Link('Border', {
	schema: Border,
	between: ['zone', 'neighbour'],
	right: ActingPerson
}) {}
class Borders extends Records.Resource('Borders', {
	from: BorderRecord,
	right: ActingPerson
}) {}

const Shipment = Schema.Struct({
	...Named,
	depotId: Schema.String.pipe(Admin.refersTo(() => DepotRecord.schema)),
	carrierId: Schema.String.pipe(Admin.refersTo(() => CarrierRecord.schema)),
	late: Schema.Boolean
});
const ids = Schema.optionalKey(Schema.Array(Schema.String));
class ShipmentRows extends Domain.Query('ShipmentRows', {
	middleware: [ActingPerson],
	input: { search: Schema.String },
	success: Schema.Array(Shipment)
}) {}
class ShipmentCount extends Domain.Query('ShipmentCount', {
	middleware: [ActingPerson],
	input: { search: Schema.String, filters: Schema.Struct({ depotId: ids }) },
	success: Schema.Int
}) {}
class Shipments extends Admin.Resource('Shipments', {
	schema: Shipment,
	right: ActingPerson,
	reads: {
		list: ShipmentRows,
		total: ShipmentCount,
		lastPage: ShipmentRows,
		record: ShipmentRows
	},
	title: 'name',
	filters: ['late'],
	open: { late: [true] },
	narrows: () => false
}) {}

const Crossing = Schema.Struct({
	...Named,
	harbourId: Schema.String.pipe(Admin.refersTo(() => HarbourRecord.schema))
});
class CrossingRows extends Domain.Query('CrossingRows', {
	middleware: [ActingPerson],
	input: { search: Schema.String },
	success: Schema.Array(Crossing)
}) {}
class CrossingCount extends Domain.Query('CrossingCount', {
	middleware: [ActingPerson],
	input: { search: Schema.String, filters: Schema.Struct({ harbourId: ids }) },
	success: Schema.Int
}) {}
class Crossings extends Admin.Resource('Crossings', {
	schema: Crossing,
	right: ActingPerson,
	reads: {
		list: CrossingRows,
		total: CrossingCount,
		lastPage: CrossingRows,
		record: CrossingRows
	},
	title: 'name'
}) {}

const made = [
	Suppliers,
	Makers,
	Depots,
	Carriers,
	Harbours,
	Products,
	Bundles,
	Clerks,
	Tickets,
	Couriers,
	Zones,
	Tours,
	Borders
] as const;
const resources = Records.all(...made);
class Trade extends Domain.Model('Trade', resources) {}
class TradeApi extends Domain.Api('TradeApi', { model: Trade }) {}
class TradeAdmin extends Admin.Panel('TradeAdmin', {
	serves: TradeApi,
	resources: [...made, Shipments, Crossings],
	dashboards: [class extends Admin.Dashboard('Desk', { metrics: [], lists: [OnOrder] }) {}]
}) {}

const trade = connect(TradeApi);

const storeBehind = (rows: Latch.Latch) =>
	Layer.effect(
		RecordStore,
		Effect.map(RecordStore, (kept) =>
			RecordStore.of({
				...kept,
				table: (shape) =>
					Effect.map(kept.table(shape), (table) => ({
						...table,
						write: (written) => Effect.andThen(Latch.await(rows), table.write(written))
					}))
			})
		)
	).pipe(Layer.provide(RecordStore.layerMemory));

const serverBehind = (rows: Latch.Latch) =>
	resources.guards.pipe(
		Layer.provideMerge(Trade.layer(resources.layer)),
		Layer.provide(Domain.InMemory),
		Layer.provideMerge(GuardsLive),
		Layer.provideMerge(Layer.mergeAll(Tables.layer, Sessions.layer)),
		Layer.provideMerge(storeBehind(rows)),
		Layer.provideMerge(
			Layer.succeed(Records.People, { now: (id) => Effect.succeed(personWith(id)) })
		)
	);

interface Heard {
	readonly resource: string;
	readonly filters: object;
}

export const openTrade = Effect.gen(function* () {
	const rows = Latch.makeUnsafe(true);
	const services = yield* Layer.build(serverBehind(rows)).pipe(
		Effect.provideService(References.MinimumLogLevel, 'Warn')
	);
	const { persons } = yield* Effect.provide(Tables, services);
	yield* persons.write(
		Object.values(PEOPLE).map((row) => ({ id: row.id, row, stream: 'script', seq: 1 }))
	);
	const inProcess = besideThePage(TradeApi, services);
	const client = withRows(
		yield* Effect.provide(
			TradeApi.clientInProcess,
			Layer.merge(Layer.succeedContext(services), carry(Effect.succeed('1:script')))
		),
		TradeApi,
		services
	);
	const asCaller = Layer.unwrap(
		Effect.map(Caller, ({ token }) => inProcess.pipe(Layer.provide(carry(token))))
	);
	const store = yield* Effect.provide(KeyValueStore.KeyValueStore, KeyValueStore.layerMemory);
	const heard: Heard[] = [];
	const answers = Latch.makeUnsafe(true);
	const shipments: Array<typeof Shipment.Type> = [];
	let running = 0;
	const tracked = <A, E, R>(asked: Effect.Effect<A, E, R>) =>
		Effect.acquireUseRelease(
			Effect.sync(() => (running += 1)),
			() => asked,
			() => Effect.sync(() => (running -= 1))
		);
	const tracking = <S extends object>(source: S) =>
		Object.fromEntries(
			Object.entries(source).map(([name, read]) => [
				name,
				typeof read !== 'function'
					? read
					: (...asked: readonly unknown[]) => {
							const answer: unknown = read(...asked);
							return Effect.isEffect(answer) ? tracked(answer) : answer;
						}
			])
		) as S;
	const listening = <R extends (typeof made)[number]>(resource: R) => {
		const { Source } = queriesOf(resource as Admin.AnyResource);
		return Layer.effect(
			Source,
			Effect.map(Source, (source) => ({
				...tracking(source),
				total: (filtered: Admin.Filtered<Admin.AnyResource>) =>
					Effect.suspend(() => {
						heard.push({ resource: resource.resourceName, filters: filtered.filters });
						return tracked(Effect.andThen(Latch.await(answers), source.total(filtered)));
					})
			}))
		);
	};
	const empty = {
		list: () => Effect.succeed({ entries: [], previous: null, next: null }),
		lastPage: () => Effect.succeed(null),
		get: () => Effect.succeed(Option.none()),
		available: Effect.succeed({}),
		choices: () => Effect.succeed({ entries: [], complete: true }),
		run: () => Effect.die('nobody runs this')
	};
	const crossings = Layer.succeed(queriesOf(Crossings).Source, {
		...empty,
		total: () => Effect.succeed(0)
	});
	const byHand = Layer.succeed(queriesOf(Shipments).Source, {
		...empty,
		total: ({ filters }) =>
			Effect.sync(() => {
				heard.push({ resource: 'Shipments', filters });
				return shipments.filter(({ depotId }) => filters.depotId?.includes(depotId) ?? true).length;
			})
	});
	const base = trade.sources(...made).pipe(Layer.provide(trade.layer), Layer.provide(asCaller));
	const [first, ...others] = made.map(listening) as [
		ReturnType<typeof listening>,
		...Array<ReturnType<typeof listening>>
	];
	const views = pagesOf(TradeAdmin, {
		title: 'Trade',
		fieldTypes,
		sources: Layer.mergeAll(first, ...others).pipe(
			Layer.provideMerge(base),
			Layer.provideMerge(Layer.merge(byHand, crossings))
		) as unknown as Layer.Layer<
			Layer.Success<typeof base | typeof byHand | typeof crossings>,
			never,
			Layer.Services<typeof base>
		>,
		person: CurrentPerson,
		holds,
		account: ({ name }) => ({ name, detail: 'Trade' })
	});
	const open = Effect.fn(function* (url: string, role: Role = 'office', measured = false) {
		const session = yield* visit('', { url, person: PEOPLE[role].id, views, store, measured });
		const answered = Effect.gen(function* () {
			for (let quiet = 0; quiet < 3; quiet = running === 0 ? quiet + 1 : 0) {
				yield* Effect.sleep('2 millis');
				yield* session.answered;
			}
		});
		yield* answered;
		heard.length = 0;
		return { ...session, answered };
	});
	return { client, open, heard, answers, rows, shipments, store };
});
