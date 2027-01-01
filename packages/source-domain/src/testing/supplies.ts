import * as Domain from '@alchemy.run/domain';
import * as InMemory from '@alchemy.run/domain/InMemory';
import { RunnerHost } from '@alchemy.run/effect-cluster/Host';
import * as Clock from 'effect/Clock';
import * as Effect from 'effect/Effect';
import * as Headers from 'effect/http/Headers';
import * as Layer from 'effect/Layer';
import * as Logger from 'effect/Logger';
import * as RpcMiddleware from 'effect/rpc/RpcMiddleware';
import * as Schema from 'effect/Schema';
import { WorkflowEngine } from 'effect/workflow';
import * as Admin from '#repo/core/internal';
import { connect, recordsOf, RecordStore } from '../index.ts';
import { Hosted } from './hosted.ts';
import { writingTo } from './log.ts';

const Someone = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	seesSecrets: Schema.Boolean,
	seesBelow: Schema.Number,
	seesOnly: Schema.NullOr(Schema.String),
	readsNotes: Schema.Boolean,
	lacks: Schema.Array(Schema.String)
});
type Someone = typeof Someone.Type;

const WHOLE = 1_000_000;

const person = (name: string, rules: Partial<Someone> = {}): Someone => ({
	id: name.toLowerCase(),
	name,
	seesSecrets: true,
	seesBelow: WHOLE,
	seesOnly: null,
	readsNotes: true,
	lacks: [],
	...rules
});
const PEOPLE = {
	ada: person('Ada'),
	rob: person('Rob', { lacks: ['MayEdit', 'MayDelete'] }),
	lea: person('Lea', { seesBelow: 100 }),
	mia: person('Mia', { seesSecrets: false }),
	kai: person('Kai', { lacks: ['MayRead'] }),
	zoe: person('Zoe', { readsNotes: false }),
	tom: person('Tom', { lacks: ['MayLink'] }),
	ned: person('Ned', { lacks: ['MayCompare'] }),
	ida: person('Ida', { seesOnly: 'mug:acme' })
};
export type PersonId = keyof typeof PEOPLE;

class Asker extends Domain.RequestContext<Asker>()('Supplies/Asker', Someone) {}
class NotAllowed extends Schema.TaggedError<NotAllowed>()('NotAllowed', {}) {}
class SignedIn extends RpcMiddleware.Service<SignedIn, { provides: Asker }>()('Supplies/SignedIn', {
	error: NotAllowed,
	requiredForClient: true
}) {}
class MayRead extends RpcMiddleware.Service<MayRead, { requires: Asker }>()('Supplies/MayRead', {
	error: NotAllowed
}) {}
class MayEdit extends RpcMiddleware.Service<MayEdit, { requires: Asker }>()('Supplies/MayEdit', {
	error: NotAllowed
}) {}
class MayLink extends RpcMiddleware.Service<MayLink, { requires: Asker }>()('Supplies/MayLink', {
	error: NotAllowed
}) {}
class MayDelete extends RpcMiddleware.Service<MayDelete, { requires: Asker }>()(
	'Supplies/MayDelete',
	{ error: NotAllowed }
) {}
class MayCompare extends RpcMiddleware.Service<MayCompare, { requires: Asker }>()(
	'Supplies/MayCompare',
	{ error: NotAllowed }
) {}
class MaySee extends RpcMiddleware.Service<MaySee, { requires: Asker }>()('Supplies/MaySee', {
	error: NotAllowed
}) {}

const holds =
	({ lacks }: Someone) =>
	({ key }: Admin.Right) =>
		!lacks.some((lacked) => key === `Supplies/${lacked}`);

const Records = recordsOf({ session: SignedIn, person: Asker, holds });

const Product = Schema.Struct({ id: Schema.String, name: Schema.String });
const Supplier = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	secret: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false)))
});

export interface Release {
	readonly version?: number;
	readonly erases?: boolean;
	readonly linked?: boolean;
}

const supplyingAt = ({ version = 0, erases = true, linked = true }: Release = {}) => {
	class ProductRecord extends Records.Aggregate('Product', {
		schema: Product,
		right: MayEdit,
		deletes: MayDelete
	}) {}
	class SupplierRecord extends Records.Aggregate('Supplier', {
		schema: Supplier,
		right: MayEdit,
		deletes: MayDelete,
		sees: ({ seesSecrets }) => (seesSecrets ? {} : { secret: false })
	}) {}
	const Supply = Schema.Struct({
		product: Schema.String.pipe(Admin.refersTo(() => ProductRecord.schema)),
		supplier: Schema.String.pipe(Admin.refersTo(() => SupplierRecord.schema)),
		cost: Schema.Int,
		note: Schema.String.check(Schema.isMaxLength(40)).pipe(
			Schema.withDecodingDefaultKey(Effect.succeed(''))
		)
	});
	class SupplyRecord extends Records.Link('Supply', {
		schema: Supply,
		between: ['product', 'supplier'],
		right: MayLink,
		sees: ({ seesBelow, seesOnly }) => ({
			...(seesBelow !== WHOLE && { cost: { lt: seesBelow } }),
			...(seesOnly !== null && { id: seesOnly })
		}),
		access: {
			note: { hidden: ({ person }) => !person.readsNotes }
		}
	}) {}
	class Products extends Records.Resource('Products', {
		from: ProductRecord,
		right: MaySee,
		title: 'name',
		lists: linked ? [{ of: () => Supplies, through: 'product' }] : [],
		version
	}) {}
	class Suppliers extends Records.Resource('Suppliers', {
		from: SupplierRecord,
		right: { list: MaySee, record: MayRead },
		title: 'name',
		lists: linked ? [{ of: () => Supplies, through: 'supplier' }] : [],
		version
	}) {}
	class Supplies extends Records.Resource('Supplies', {
		from: SupplyRecord,
		right: { list: MaySee, record: MayCompare },
		search: ['supplier', 'note'],
		sorts: ['cost', 'id'],
		exports: MaySee,
		version
	}) {}
	const together = [Products, Suppliers, Supplies] as const;
	const resources = Records.all(
		...(linked ? together : (together.slice(0, 2) as unknown as typeof together))
	);
	class Shop extends Domain.Model('Supplying', {
		...resources,
		policies: erases ? resources.policies : ([] as unknown as typeof resources.policies)
	}) {}
	class ShopApi extends Domain.Api('SupplyingApi', { model: Shop }) {}
	return {
		ShopApi,
		ProductRecord,
		SupplierRecord,
		SupplyRecord,
		Products,
		Suppliers,
		Supplies,
		live: resources.guards.pipe(Layer.provideMerge(Shop.layer(resources.layer)))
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
	Layer.succeed(MaySee, allow(MaySee)),
	Layer.succeed(MayCompare, allow(MayCompare)),
	Layer.succeed(MayEdit, allow(MayEdit)),
	Layer.succeed(MayLink, allow(MayLink)),
	Layer.succeed(MayDelete, allow(MayDelete)),
	Layer.succeed(Records.People, {
		now: (id) => Effect.succeed(PEOPLE[id as PersonId] ?? null)
	})
);

const layerRunner = Layer.succeed(RunnerHost, { host: () => Effect.void });
type Host = ReturnType<typeof InMemory.make>['layer'];

export const openSupplying = Effect.fn(function* ({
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
	const shop = supplyingAt(release);
	const { ShopApi } = shop;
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
	).pipe(Effect.provideService(Hosted, ShopApi.model));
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
				(sources) => Effect.provide(connect(ShopApi).source(shop.Supplies), sources)
			)
		);
	return { ...shop, context, here, as, sourceOf, heard, ada: yield* as('ada') };
});
export type OpenSupplying = Effect.Success<ReturnType<typeof openSupplying>>;
