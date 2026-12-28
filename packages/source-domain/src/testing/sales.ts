import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Headers from 'effect/http/Headers';
import * as Layer from 'effect/Layer';
import * as RpcMiddleware from 'effect/rpc/RpcMiddleware';
import * as Schema from 'effect/Schema';
import * as Admin from '#repo/core/internal';
import { RecordArchived, RecordMissing, recordsOf, RecordStore, snapshotOf } from '../index.ts';

const ROLES = [
	'office',
	'clerk',
	'editor',
	'reader',
	'counter',
	'guide',
	'driver',
	'planner'
] as const;
type Role = (typeof ROLES)[number];
const Someone = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	role: Schema.Literals(ROLES)
});
type Someone = typeof Someone.Type;

class Asker extends Domain.RequestContext<Asker>()('Sales/Asker', Someone) {}
class NotAllowed extends Schema.TaggedError<NotAllowed>()('NotAllowed', {}) {}
const refused = { error: NotAllowed };
class SignedIn extends RpcMiddleware.Service<SignedIn, { provides: Asker }>()('Sales/SignedIn', {
	...refused,
	requiredForClient: true
}) {}
class MayList extends RpcMiddleware.Service<MayList, { requires: Asker }>()(
	'Sales/MayList',
	refused
) {}
class MayListShops extends RpcMiddleware.Service<MayListShops, { requires: Asker }>()(
	'Sales/MayListShops',
	refused
) {}
class MayOpen extends RpcMiddleware.Service<MayOpen, { requires: Asker }>()(
	'Sales/MayOpen',
	refused
) {}
class MayChange extends RpcMiddleware.Service<MayChange, { requires: Asker }>()(
	'Sales/MayChange',
	refused
) {}

class MayPlan extends RpcMiddleware.Service<MayPlan, { requires: Asker }>()(
	'Sales/MayPlan',
	refused
) {}

const LACKS: Readonly<Record<Role, readonly string[]>> = {
	office: [],
	clerk: [],
	editor: [MayList.key],
	reader: [MayChange.key],
	counter: [MayOpen.key, MayChange.key],
	guide: [MayList.key, MayListShops.key, MayChange.key],
	driver: [MayListShops.key, MayChange.key, MayPlan.key],
	planner: [MayListShops.key, MayChange.key]
};
const holds =
	({ role }: Someone) =>
	({ key }: Admin.Right) =>
		!LACKS[role].includes(key);

const Records = recordsOf({ session: SignedIn, person: Asker, holds });

const Shop = Schema.Struct({ id: Schema.String, name: Schema.String });
class ShopRecord extends Records.Aggregate('Shop', { schema: Shop, right: MayChange }) {}
class Shops extends Records.Resource('Shops', {
	from: ShopRecord,
	right: { list: MayListShops, record: MayOpen },
	title: 'name'
}) {}

const Sale = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	shopId: Schema.String.pipe(Admin.refersTo(() => ShopRecord.schema)),
	depotId: Schema.String.pipe(Admin.refersTo(() => ShopRecord.schema)),
	pieces: Schema.Int,
	start: Schema.Int,
	stage: Schema.Literals(['calm', 'police']),
	announced: Schema.Boolean
});
type Sale = typeof Sale.Type;

class SaleAnnounced extends Domain.Event('SaleAnnounced', snapshotOf(Sale)) {}
class NothingToSell extends Domain.Rejection('NothingToSell') {}
class AnnounceSale extends Domain.Command('AnnounceSale', {
	middleware: [SignedIn, MayOpen],
	input: { id: Schema.String, words: Schema.String },
	events: [SaleAnnounced],
	rejects: [RecordMissing, RecordArchived, NothingToSell]
}) {}

const forTheOffice = {
	hidden: ({ person }: { readonly person: Someone }) => person.role !== 'office'
};
class SaleRecord extends Records.Aggregate('Sale', {
	schema: Sale,
	right: MayChange,
	access: { pieces: forTheOffice, start: forTheOffice, stage: forTheOffice },
	commands: [AnnounceSale],
	decide: { AnnounceSale: () => ({ announced: true }) }
}) {}

const announcing = {
	command: AnnounceSale,
	right: MayOpen,
	on: SaleRecord.schema,
	title: 'Announce',
	given: { id: 'id' }
} as const;

class Lamps extends Records.Lens('Lamps', {
	from: SaleRecord,
	right: MayPlan,
	where: () => ({ name: 'Lamps' }),
	filters: ['depotId']
}) {}

class Sales extends Records.Resource('Sales', {
	from: SaleRecord,
	right: { list: MayList, record: MayOpen },
	title: 'name',
	search: ['name'],
	filters: ['name', 'announced', 'shopId'],
	lenses: [Lamps],
	actions: [
		Admin.Action('Announce', { ...announcing, when: { announced: [false] } }),
		Admin.Action('AnnounceInTime', {
			...announcing,
			during: ({ start }: Sale) => ({ until: start })
		}),
		Admin.Action('AnnounceGoods', {
			...announcing,
			blockedBy: ({ pieces }: Sale) => (pieces === 0 ? new NothingToSell() : undefined)
		}),
		Admin.Action('AnnounceWithPolice', { ...announcing, when: { stage: ['police'] } })
	]
}) {}

const resources = Records.all(Shops, Sales);
class Market extends Domain.Model('Sales', resources) {}
class MarketApi extends Domain.Api('SalesApi', { model: Market }) {}

const allow = (right: Admin.Right) =>
	Effect.fn(function* <A, E, R>(effect: Effect.Effect<A, E, R>) {
		return yield* holds(yield* Asker)(right) ? effect : new NotAllowed();
	});
const isRole = Schema.is(Schema.Literals(ROLES));
const guards = Layer.mergeAll(
	Layer.succeed(SignedIn, (effect, { headers }) => {
		const { role } = headers;
		return isRole(role)
			? Effect.provideService(effect, Asker, { id: role, name: role, role })
			: new NotAllowed();
	}),
	Layer.succeed(MayList, allow(MayList)),
	Layer.succeed(MayListShops, allow(MayListShops)),
	Layer.succeed(MayOpen, allow(MayOpen)),
	Layer.succeed(MayChange, allow(MayChange)),
	Layer.succeed(MayPlan, allow(MayPlan)),
	Layer.succeed(Records.People, { now: () => Effect.succeed(null) })
);

export const openSales = Effect.gen(function* () {
	const context = yield* Layer.build(
		resources.guards.pipe(
			Layer.provideMerge(Market.layer(resources.layer)),
			Layer.provide(Domain.InMemory),
			Layer.provideMerge(Layer.merge(RecordStore.layerMemory, guards))
		)
	);
	return (role: Role) =>
		Effect.provideContext(
			Effect.provide(
				MarketApi.clientInProcess,
				RpcMiddleware.layerClient(SignedIn, ({ request, next }) =>
					next({ ...request, headers: Headers.set(request.headers, 'role', role) })
				)
			),
			context
		);
});
