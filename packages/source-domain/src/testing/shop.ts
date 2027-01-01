import * as Domain from '@alchemy.run/domain';
import * as InMemory from '@alchemy.run/domain/InMemory';
import { RunnerHost } from '@alchemy.run/effect-cluster/Host';
import * as Clock from 'effect/Clock';
import * as Effect from 'effect/Effect';
import * as Headers from 'effect/http/Headers';
import * as Layer from 'effect/Layer';
import * as Logger from 'effect/Logger';
import * as References from 'effect/References';
import * as RpcMiddleware from 'effect/rpc/RpcMiddleware';
import * as Schema from 'effect/Schema';
import { WorkflowEngine } from 'effect/workflow';
import * as Admin from '#repo/core/internal';
import { connect, recordsOf, RecordStore } from '../index.ts';
import { writingTo } from './log.ts';
import { Hosted } from './hosted.ts';

export const SECRET = 'Zanzibar';

const Someone = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	seesAll: Schema.Boolean,
	lacks: Schema.Array(Schema.Literals(['MayRead', 'MayEdit', 'MayDelete']))
});
type Someone = typeof Someone.Type;

const person = (id: string, seesAll: boolean, ...lacks: Someone['lacks']): Someone => ({
	id,
	name: `${id[0]?.toUpperCase()}${id.slice(1)}`,
	seesAll,
	lacks
});
const PEOPLE = {
	ada: person('ada', true),
	bo: person('bo', true, 'MayDelete'),
	gil: person('gil', true, 'MayRead'),
	kim: person('kim', false),
	max: person('max', false)
};
export type PersonId = keyof typeof PEOPLE;

class Asker extends Domain.RequestContext<Asker>()('Shop/Asker', Someone) {}
class NotAllowed extends Schema.TaggedError<NotAllowed>()('NotAllowed', {}) {}
class SignedIn extends RpcMiddleware.Service<SignedIn, { provides: Asker }>()('Shop/SignedIn', {
	error: NotAllowed,
	requiredForClient: true
}) {}
class MayRead extends RpcMiddleware.Service<MayRead, { requires: Asker }>()('Shop/MayRead', {
	error: NotAllowed
}) {}
class MayEdit extends RpcMiddleware.Service<MayEdit, { requires: Asker }>()('Shop/MayEdit', {
	error: NotAllowed
}) {}
class MayDelete extends RpcMiddleware.Service<MayDelete, { requires: Asker }>()('Shop/MayDelete', {
	error: NotAllowed
}) {}

const holds =
	({ lacks }: Someone) =>
	({ key }: Admin.Right) =>
		!lacks.some((lacked) => key === `Shop/${lacked}`);

const Records = recordsOf({ session: SignedIn, person: Asker, holds });

const Customer = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	note: Schema.String,
	hidden: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false)))
});
const Tag = Schema.Struct({ id: Schema.String, name: Schema.String });

export interface Release {
	readonly version?: number;
	readonly deletes?: boolean;
	readonly erases?: boolean;
	readonly named?: string;
	readonly farewells?: string[];
}

const NO_FAREWELLS: string[] = [];

const shopAt = ({
	version = 0,
	deletes = true,
	erases = true,
	named = 'Customers',
	farewells = NO_FAREWELLS
}: Release = {}) => {
	const deleting = (deletes ? { deletes: MayDelete } : {}) as {
		readonly deletes: typeof MayDelete;
	};
	class CustomerRecord extends Records.Aggregate('Customer', {
		schema: Customer,
		right: MayEdit,
		sees: ({ seesAll }) => (seesAll ? {} : { hidden: false }),
		...deleting
	}) {}
	class TagRecord extends Records.Aggregate('Tag', {
		schema: Tag,
		right: MayEdit,
		...deleting
	}) {}
	const toCustomer = Schema.String.pipe(Admin.refersTo(() => CustomerRecord.schema));
	const Order = Schema.Struct({
		id: Schema.String,
		title: Schema.String,
		customerId: Schema.NullOr(toCustomer),
		tagIds: Schema.Array(Schema.String.pipe(Admin.refersTo(() => TagRecord.schema))).check(
			Schema.isMaxLength(2)
		),
		lines: Admin.Parts(
			Schema.Struct({ id: Schema.String, text: Schema.String, customerId: toCustomer }),
			{ title: 'text', most: 5 }
		)
	});
	class OrderRecord extends Records.Aggregate('Order', { schema: Order, right: MayEdit }) {}
	class Shelved extends Records.Lens('Shelved', {
		from: CustomerRecord,
		where: () => ({ archived: true }),
		sort: { by: 'id' }
	}) {}
	class Customers extends Records.Resource(named as 'Customers', {
		from: CustomerRecord,
		right: MayRead,
		title: 'name',
		search: ['name'],
		filters: ['name'],
		sorts: ['id', 'name'],
		onMany: deletes ? ['Archive', 'Restore', 'Delete'] : ['Archive', 'Restore'],
		lenses: [Shelved],
		version
	}) {}
	class Tags extends Records.Resource('Tags', {
		from: TagRecord,
		right: MayRead,
		title: 'name',
		version
	}) {}
	class Orders extends Records.Resource('Orders', {
		from: OrderRecord,
		right: MayRead,
		title: 'title',
		search: ['title', 'customerId'],
		filters: ['customerId', 'tagIds'],
		sorts: ['id'],
		version
	}) {}
	const resources = Records.all(Customers, Tags, Orders);
	const Farewell = Domain.Policy('Farewell', {
		from: CustomerRecord,
		on: [CustomerRecord.Deleted]
	});
	const farewell = Farewell.toLayer(
		Effect.succeed(({ event }) => Effect.sync(() => void farewells.push(event.id)))
	);
	class Shop extends Domain.Model('Shop', {
		...resources,
		policies: [...(erases ? resources.policies : []), ...(deletes ? [Farewell] : [])]
	}) {}
	class ShopApi extends Domain.Api('ShopApi', { model: Shop }) {}
	const own = (deletes ? farewell : Layer.empty) as typeof farewell;
	return {
		ShopApi,
		CustomerRecord,
		TagRecord,
		Customers,
		live: resources.guards.pipe(
			Layer.provideMerge(Shop.layer(Layer.mergeAll(resources.layer, own)))
		)
	};
};

const allow = (right: Admin.Right) =>
	Effect.fn(function* <A, E, R>(effect: Effect.Effect<A, E, R>) {
		return yield* holds(yield* Asker)(right) ? effect : new NotAllowed();
	});
const guardsLive = Layer.mergeAll(
	Layer.succeed(SignedIn, (effect, { headers }) =>
		Effect.provideService(effect, Asker, PEOPLE[headers['person'] as PersonId])
	),
	Layer.succeed(MayRead, allow(MayRead)),
	Layer.succeed(MayEdit, allow(MayEdit)),
	Layer.succeed(MayDelete, allow(MayDelete)),
	Layer.succeed(Records.People, {
		now: (id) => Effect.succeed(PEOPLE[id as PersonId] ?? null)
	})
);

const layerRunner = Layer.succeed(RunnerHost, { host: () => Effect.void });

type Host = ReturnType<typeof InMemory.make>['layer'];

export const openShop = Effect.fn(function* ({
	store = RecordStore.layerMemory,
	host,
	clock,
	heard = [],
	onRunner = false,
	...release
}: Release & {
	readonly store?: Layer.Layer<RecordStore, unknown>;
	readonly host?: Host;
	readonly clock?: Clock.Clock;
	readonly heard?: string[];
	readonly onRunner?: boolean;
} = {}) {
	const shop = shopAt(release);
	const { ShopApi, Customers } = shop;
	const context = yield* Layer.build(
		shop.live.pipe(
			Layer.provide(host ? Layer.empty : WorkflowEngine.layerMemory),
			Layer.provide(host ?? InMemory.make().layer),
			Layer.provideMerge(store),
			Layer.provideMerge(guardsLive),
			Layer.provide(Logger.layer([writingTo(heard)])),
			Layer.provide(clock ? Layer.succeed(Clock.Clock, clock) : Layer.empty),
			Layer.provide(onRunner ? layerRunner : Layer.empty)
		)
	).pipe(
		Effect.provideService(Hosted, ShopApi.model),
		Effect.provideService(References.MinimumLogLevel, 'Info')
	);
	const here = <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.provide(effect, context);
	const carry = (id: PersonId) =>
		RpcMiddleware.layerClient(SignedIn, ({ request, next }) =>
			next({ ...request, headers: Headers.set(request.headers, 'person', id) })
		);
	const as = (id: PersonId) => here(Effect.provide(ShopApi.clientInProcess, carry(id)));
	const sourceOf = (id: PersonId) =>
		here(
			Effect.flatMap(
				Layer.build(
					connect(ShopApi).layer.pipe(
						Layer.provide(ShopApi.layerClientInProcess),
						Layer.provide(carry(id))
					)
				),
				(sources) => Effect.provide(connect(ShopApi).source(Customers), sources)
			)
		);
	return { ...shop, context, here, as, sourceOf, heard, ada: yield* as('ada') };
});
export type OpenShop = Effect.Success<ReturnType<typeof openShop>>;
