import * as Domain from '@alchemy.run/domain';
import { toToolkit } from '@alchemy.run/domain/Ai';
import * as InMemory from '@alchemy.run/domain/InMemory';
import type * as Cause from 'effect/Cause';
import * as Clock from 'effect/Clock';
import * as Context from 'effect/Context';
import * as Deferred from 'effect/Deferred';
import type * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';
import * as Headers from 'effect/http/Headers';
import * as Layer from 'effect/Layer';
import * as Logger from 'effect/Logger';
import * as Option from 'effect/Option';
import * as References from 'effect/References';
import * as RpcMiddleware from 'effect/rpc/RpcMiddleware';
import * as Schedule from 'effect/Schedule';
import * as Schema from 'effect/Schema';
import * as SqlError from 'effect/sql/SqlError';
import * as Stream from 'effect/Stream';
import { WorkflowEngine } from 'effect/workflow';
import * as Admin from '#repo/core/internal';
import {
	connect,
	RecordArchived,
	RecordMissing,
	recordsOf,
	RecordStore,
	snapshotOf
} from '../index.ts';
import { RunPace } from '../run-live.ts';
import { PilasterRunStarted, PilasterRunWork } from '../run.ts';
import { makeTime } from './time.ts';
import { Hosted } from './hosted.ts';

const Someone = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	role: Schema.Literals(['seller', 'clerk', 'nobody']),
	lacks: Schema.Array(Schema.String)
});
export type Someone = typeof Someone.Type;

class Asker extends Domain.RequestContext<Asker>()('Market/Asker', Someone) {}
class NotAllowed extends Schema.TaggedError<NotAllowed>()('NotAllowed', { right: Schema.String }) {}
class SignedIn extends RpcMiddleware.Service<SignedIn, { provides: Asker }>()('Market/SignedIn', {
	error: NotAllowed,
	requiredForClient: true
}) {}
class MayList extends RpcMiddleware.Service<MayList, { requires: Asker }>()('Market/MayList', {
	error: NotAllowed
}) {}
class MayOpen extends RpcMiddleware.Service<MayOpen, { requires: Asker }>()('Market/MayOpen', {
	error: NotAllowed
}) {}
class MaySell extends RpcMiddleware.Service<MaySell, { requires: Asker }>()('Market/MaySell', {
	error: NotAllowed
}) {}
export const RIGHTS = [SignedIn, MayList, MayOpen, MaySell] as const;

const holds =
	({ role, lacks }: Someone) =>
	({ key }: Admin.Right) =>
		!lacks.includes(key) && (key !== SignedIn.key || role !== 'nobody');

const Records = recordsOf({ session: SignedIn, person: Asker, holds });
const { People } = Records;

const Product = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	state: Admin.Choice({ draft: 'Draft', onSale: 'On sale', soldOut: 'Sold out' }),
	campaign: Schema.String,
	locked: Schema.Boolean,
	secret: Schema.Boolean,
	label: Schema.String,
	price: Schema.Number
});
type Product = typeof Product.Type;

const Loose = Schema.Struct(Product.fields);
class ProductOnSale extends Domain.Event('ProductOnSale', snapshotOf(Loose)) {}
class ProductLocked extends Domain.Rejection('ProductLocked') {}
class ProductSoldOut extends Domain.Rejection('ProductSoldOut') {}
class PriceBelowCost extends Domain.Rejection('PriceBelowCost', { cost: Schema.Int }) {}
class PutOnSale extends Domain.Command('PutOnSale', {
	middleware: [SignedIn, MaySell],
	input: { id: Schema.String, campaign: Schema.String },
	events: [ProductOnSale],
	rejects: [RecordMissing, RecordArchived, ProductLocked, ProductSoldOut, PriceBelowCost]
}) {}

class ProductLabelled extends Domain.Event('ProductLabelled', snapshotOf(Loose)) {}
class LabelProduct extends Domain.Command('LabelProduct', {
	middleware: [SignedIn, MaySell],
	input: {
		id: Schema.String,
		text: Schema.String.check(Schema.isMaxLength(5)),
		campaign: Schema.String
	},
	events: [ProductLabelled],
	rejects: [RecordMissing, RecordArchived]
}) {}

export const rule: {
	dies: (product: Product) => boolean;
	hangs: (product: Product) => boolean;
	takes: Duration.Input;
	asked: string[];
	askers: string[];
} = { dies: () => false, hangs: () => false, takes: 0, asked: [], askers: [] };

class ProductRecord extends Records.Aggregate('Product', {
	schema: Loose,
	right: SignedIn,
	sees: ({ role }) => (role === 'seller' ? {} : { secret: false }),
	access: {
		secret: { hidden: ({ person }) => person.role !== 'seller' },
		label: { hidden: ({ person }) => person.lacks.includes('label') }
	},
	commands: [PutOnSale, LabelProduct],
	decide: {
		LabelProduct: (_, { campaign }) => ({ campaign }),
		PutOnSale: Effect.fn(function* (product, { campaign }) {
			rule.asked.push(product.id);
			rule.askers.push((yield* Asker).name);
			if (rule.dies(product)) return yield* Effect.die('The rule itself is broken');
			while (rule.hangs(product)) yield* Effect.sleep('20 millis');
			yield* Effect.sleep(rule.takes);
			if (product.locked) return yield* new ProductLocked();
			if (campaign === 'half price') return yield* new PriceBelowCost({ cost: 7 });
			return { state: 'onSale' as const, campaign };
		})
	}
}) {}

export const Sell = Admin.Action('PutOnSale', {
	command: PutOnSale,
	right: MaySell,
	on: ProductRecord.schema,
	many: true,
	title: 'Put on sale',
	when: { state: ['draft', 'soldOut'] },
	blockedBy: ({ state }) => (state === 'soldOut' ? new ProductSoldOut() : undefined),
	given: { id: 'id' },
	refusals: {
		ProductLocked: { text: () => 'It is locked.' },
		ProductSoldOut: { text: () => 'It is sold out.' },
		PriceBelowCost: { text: ({ cost }) => `It costs us ${cost}.` }
	}
});

const Label = Admin.Action('LabelProduct', {
	command: LabelProduct,
	right: MaySell,
	on: ProductRecord.schema,
	many: true,
	title: 'Label',
	given: { id: 'id', text: 'label' }
});

export const task: {
	where: (asked: Admin.LensAsked<Someone>) => Domain.Filter<Pick<Product, 'state' | 'price'>>;
} = { where: () => ({ state: 'draft' }) };
class MaySort extends RpcMiddleware.Service<MaySort>()('Market/MaySort', { error: NotAllowed }) {}
class Unsold extends Records.Lens('Unsold', {
	from: ProductRecord,
	right: MaySort,
	where: (asked) => task.where(asked)
}) {}

class Tag extends Records.Filter('Tag', {
	from: ProductRecord,
	title: 'Price tag',
	choices: { sale: { title: 'On sale', where: () => ({ label: 'sale' }) } }
}) {}

const Offer = Schema.Struct({
	id: Schema.String,
	productId: Schema.NullOr(Schema.String.pipe(Admin.refersTo(() => ProductRecord.schema))),
	shop: Schema.Literals(['north', 'south'])
});
class MayCount extends RpcMiddleware.Service<MayCount>()('Market/MayCount', {
	error: NotAllowed
}) {}
class OffersClosed extends Domain.Rejection('OffersClosed') {}
const reading = [SignedIn, MayList, MayOpen, MaySort] as const;
const offered = {
	search: Schema.String,
	filters: Schema.Struct({
		shop: Schema.optionalKey(Schema.Array(Schema.String)),
		unlisted: Schema.optionalKey(Schema.Array(Schema.String))
	})
};
const ordered = {
	...offered,
	sort: Schema.Struct({ by: Schema.Literal('id'), descending: Schema.Boolean }),
	take: Admin.PageSize
};
class OfferPage extends Domain.Query('OfferPage', {
	middleware: reading,
	input: { ...ordered, after: Schema.NullOr(Schema.String) },
	success: Admin.LensPage(Offer),
	rejects: [OffersClosed]
}) {}
class OfferCount extends Domain.Query('OfferCount', {
	middleware: [...reading, MayCount],
	input: offered,
	success: Schema.Int
}) {}
class OfferLastPage extends Domain.Query('OfferLastPage', {
	middleware: reading,
	input: ordered,
	success: Schema.NullOr(Schema.String)
}) {}
export const offers: {
	rows: ReadonlyArray<typeof Offer.Type>;
	askers: string[];
	before: (after: string | null) => Effect.Effect<void, 'closed'>;
} = { rows: [], askers: [], before: () => Effect.void };

const matching = ({ search, filters: { shop } }: (typeof OfferCount)['~input']) =>
	offers.rows.filter((row) => row.id.includes(search) && (shop?.includes(row.shop) ?? true));
const OffersLive = Layer.mergeAll(
	OfferPage.toLayer(
		Effect.succeed(
			Effect.fn(function* ({ after, take, ...asked }) {
				offers.askers.push((yield* Asker).id);
				yield* Effect.mapError(offers.before(after), () => new OffersClosed());
				const from = Number(after ?? 0);
				const found = matching(asked);
				return {
					entries: found.slice(from, from + take).map((record) => ({ record, labels: {} })),
					previous: null,
					before: null,
					next: from + take < found.length ? String(from + take) : null
				};
			})
		)
	),
	OfferCount.toLayer(Effect.succeed((asked) => Effect.sync(() => matching(asked).length))),
	OfferLastPage.toLayer(Effect.succeed(() => Effect.succeed(null)))
);
class Offers extends Admin.Lens('Offers', {
	schema: Offer,
	reads: { list: OfferPage, total: OfferCount, lastPage: OfferLastPage },
	right: MaySort,
	record: { of: ProductRecord.schema, by: 'productId' },
	list: ['shop'],
	sort: { by: 'id' },
	search: true,
	filters: ['shop']
}) {}

class Products extends Records.Resource('Products', {
	from: ProductRecord,
	right: { list: MayList, record: MayOpen },
	title: 'name',
	search: ['name'],
	filters: ['state', 'locked', 'secret', 'price', 'label', Tag],
	sorts: ['name'],
	actions: [Sell, Label],
	onMany: ['Archive', 'Restore'],
	lenses: [Unsold, Offers]
}) {}

const Stall = Schema.Struct({ id: Schema.String, place: Schema.String, open: Schema.Boolean });
class StallChanged extends Domain.Event('StallChanged', {
	stall: Stall,
	by: Schema.Struct({ id: Schema.String, name: Schema.String })
}) {}
class StallMissing extends Domain.Rejection('StallMissing') {}
class CloseStall extends Domain.Command('CloseStall', {
	middleware: [SignedIn, MaySell],
	input: { id: Schema.String },
	events: [StallChanged],
	rejects: [StallMissing]
}) {}

class StallLog extends Domain.Aggregate('Stall', {
	id: Schema.String,
	state: Schema.NullOr(Stall),
	initial: null,
	commands: [CloseStall],
	keyOf: ({ id }) => id,
	decide: {
		CloseStall: Effect.fn(function* (stall) {
			const { id, name } = yield* Asker;
			if (!stall) return yield* new StallMissing();
			return [new StallChanged({ stall: { ...stall, open: false }, by: { id, name } })];
		})
	},
	evolve: { StallChanged: (_, { stall }) => stall }
}) {}

const stalls = Records.ByHand({
	schema: Stall,
	aggregate: StallLog,
	record: ({ stall }) => stall
});
class OpenStalls extends Records.Lens('OpenStalls', {
	from: stalls,
	where: () => ({ open: true })
}) {}
class Stalls extends Records.Resource('Stalls', {
	from: stalls,
	right: MayList,
	title: 'place',
	actions: [
		Admin.Action('CloseStall', {
			command: CloseStall,
			right: MaySell,
			on: Stall,
			many: true,
			title: 'Close stall',
			when: { open: [true] },
			given: { id: 'id' },
			refusals: { StallMissing: { text: () => 'It is gone.' } }
		})
	],
	lenses: [OpenStalls]
}) {}

const resources = Records.all(Products, Stalls);
class Heard extends Domain.View('Heard', {
	from: [resources.aggregates[2]],
	key: Schema.String,
	keyOf: { PilasterRun: ({ event }) => event.id },
	state: Schema.Array(Schema.String),
	initial: [],
	evolve: { PilasterRun: (heard, event) => [...heard, JSON.stringify(event)] }
}) {}
class Caused extends Domain.View('Caused', {
	from: [ProductRecord],
	key: Schema.String,
	keyOf: { Product: ({ envelope }) => envelope.correlationId },
	state: Schema.Array(Schema.String),
	initial: [],
	evolve: { Product: (caused, { record }) => [...caused, record.id] }
}) {}
class Market extends Domain.Model('Market', {
	...resources,
	views: [...resources.views, Heard, Caused],
	queries: [...resources.queries, OfferPage, OfferCount, OfferLastPage]
}) {}
export class MarketApi extends Domain.Api('MarketApi', { model: Market }) {}
Admin.Panel('Market', { serves: MarketApi, resources: [Products, Stalls] });

class Quiet extends Records.Resource('Quiet', {
	from: ProductRecord,
	right: SignedIn,
	title: 'name'
}) {}
const quiet = Records.all(Quiet);
class Brought extends Records.Resource('Brought', {
	from: ProductRecord,
	right: SignedIn,
	title: 'name',
	imports: SignedIn
}) {}
const connected = { some: resources, none: quiet, import: Records.all(Brought) };
const NAMES = [
	'aggregateName',
	'policyName',
	'sagaName',
	'rewriteName',
	'queryName',
	'compactionName',
	'decisionName'
] as const;
const nameOf = (member: object) =>
	NAMES.map((key) => (member as Readonly<Record<string, unknown>>)[key]).find(Boolean);
const modelWithout = (parts: object, lost: readonly string[]) =>
	Domain.Model('Smaller', {
		...(parts as typeof quiet),
		...Object.fromEntries(
			Object.entries(parts).flatMap(([part, members]) =>
				Array.isArray(members)
					? [[part, members.filter((member) => !lost.includes(String(nameOf(member))))]]
					: []
			)
		)
	});
export const connectWithout = (runs: keyof typeof connected, ...lost: readonly string[]): void => {
	const model = modelWithout(connected[runs], lost);
	connect(class extends Domain.Api('SmallerApi', { model }) {});
};
export const serveWithout = (...lost: readonly string[]) =>
	Layer.build(
		(
			modelWithout(quiet, lost).layer(quiet.layer as never) as Layer.Layer<
				never,
				never,
				RecordStore
			>
		).pipe(
			Layer.provide(InMemory.make().layer),
			Layer.provide(RecordStore.layerMemory),
			Layer.provide(Layer.succeed(SignedIn, (effect) => effect as never))
		)
	);
class Bare extends Domain.Model('Bare', {
	aggregates: [ProductRecord],
	decisions: ProductRecord.decisions,
	views: Quiet.views,
	projections: Quiet.projections,
	queries: Quiet.queries,
	policies: Quiet.policies,
	rewrites: Quiet.rewrites
}) {}
export const sendWithoutParts = Effect.flatMap(Records.Notices, ({ send }) =>
	send({ id: 'due', to: SignedIn, text: 'The report is due' })
).pipe(
	Effect.provide(
		quiet.guards.pipe(
			Layer.provide(Bare.layer(Quiet.layer)),
			Layer.provide(InMemory.make().layer),
			Layer.provide(RecordStore.layerMemory),
			Layer.provide(Layer.succeed(SignedIn, (effect) => effect as never))
		)
	)
);
export const serveWithoutOffers = () =>
	Layer.build(
		(
			Market.layer(
				Layer.merge(resources.layer as never, OffersLive)
			) as unknown as Layer.Layer<never>
		).pipe(
			Layer.provide([InMemory.make().layer, WorkflowEngine.layerMemory, RecordStore.layerMemory]),
			Layer.provide(Layer.succeed(People, { now: () => Effect.succeed(null) }))
		)
	);
const market = connect(MarketApi);

const person = (id: string, role: Someone['role'], lacks: readonly string[] = []): Someone => ({
	id,
	name: id,
	role,
	lacks
});

const allow = (right: Admin.Right) =>
	Effect.fn(function* <A, E, R>(effect: Effect.Effect<A, E, R>) {
		const asker = yield* Asker;
		return yield* holds(asker)(right) ? effect : new NotAllowed({ right: right.key });
	});

const TOOLS = [
	'PutOnSaleOnMany',
	'ArchiveProductOnMany',
	'RestoreProductOnMany',
	'PilasterCancelRun',
	'PilasterRunAnswer',
	'PilasterArrange',
	'PilasterPulse'
] as const;

const brokenStatementIn = (cause: Cause.Cause<unknown>) =>
	cause.reasons
		.map((reason) => (reason._tag === 'Die' ? reason.defect : undefined))
		.find((defect) => SqlError.isSqlError(defect) && !defect.isRetryable);

export const openMarket = Effect.fn(function* ({
	store = RecordStore.layerMemory,
	host,
	pace = {}
}: {
	readonly store?: Layer.Layer<RecordStore, unknown>;
	readonly host?: ReturnType<typeof InMemory.make>['layer'];
	readonly pace?: Partial<typeof RunPace.Service>;
} = {}) {
	Object.assign(rule, {
		dies: () => false,
		hangs: () => false,
		takes: 0,
		asked: [],
		askers: []
	});
	task.where = () => ({ state: 'draft' });
	Object.assign(offers, { rows: [], askers: [], before: () => Effect.void });
	const time = yield* makeTime;
	const broken = yield* Deferred.make<never>();
	const listener = Logger.make(({ cause }) => {
		const statement = brokenStatementIn(cause);
		if (statement) Deferred.doneUnsafe(broken, Effect.die(statement));
	});
	const people = new Map(
		[person('ada', 'seller'), person('bo', 'seller'), person('cy', 'clerk')].map((one) => [
			one.id,
			one
		])
	);
	const directory = {
		people,
		asks: 0,
		answers: (id: string): Effect.Effect<Someone | null, unknown> =>
			Effect.sync(() => people.get(id) ?? null)
	};
	const guards = Layer.mergeAll(
		Layer.succeed(SignedIn, (effect, { headers }) => {
			const asker = people.get(headers['person'] ?? '') ?? person('', 'nobody');
			return holds(asker)(SignedIn)
				? Effect.provideService(effect, Asker, asker)
				: Effect.fail(new NotAllowed({ right: SignedIn.key }));
		}),
		Layer.succeed(MayList, allow(MayList)),
		Layer.succeed(MayOpen, allow(MayOpen)),
		Layer.succeed(MaySell, allow(MaySell)),
		Layer.succeed(MaySort, (effect) => effect),
		Layer.succeed(MayCount, (effect) => effect),
		Layer.succeed(People, {
			now: (id) =>
				Effect.suspend(() => {
					directory.asks += 1;
					return directory.answers(id);
				})
		}),
		Layer.effect(
			RunPace,
			Effect.map(RunPace, (usual) => ({ ...usual, ...pace }))
		),
		Layer.succeed(Clock.Clock, time.clock)
	);
	const context = yield* Layer.build(
		resources.guards.pipe(
			Layer.provideMerge(
				Market.layer(Layer.merge(resources.layer.pipe(Layer.provide(OffersLive)), OffersLive))
			),
			Layer.provide(host ? Layer.empty : WorkflowEngine.layerMemory),
			Layer.provide(host ?? InMemory.make({ now: time.now }).layer),
			Layer.provideMerge(store),
			Layer.provideMerge(guards),
			Layer.provide(Logger.layer([listener], { mergeWithExisting: true }))
		)
	).pipe(
		Effect.provideService(Hosted, Market),
		Effect.provideService(References.MinimumLogLevel, 'Warn')
	);
	const here = <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.provide(effect, context);
	const carry = (id: string) =>
		RpcMiddleware.layerClient(SignedIn, ({ request, next }) =>
			next({ ...request, headers: Headers.set(request.headers, 'person', id) })
		);
	const as = (id: string) => here(Effect.provide(MarketApi.clientInProcess, carry(id)));
	const panelOf = (id: string) =>
		here(
			Layer.build(
				market
					.sources(Products)
					.pipe(Layer.provide(MarketApi.layerClientInProcess), Layer.provide(carry(id)))
			)
		).pipe(Effect.map((sources) => Context.get(sources, Admin.PanelSource)));
	const tool = (id: string, name: (typeof TOOLS)[number], input: object) => {
		const { toolkit, layer } = toToolkit(MarketApi, {
			expose: TOOLS,
			headers: Effect.succeed({ person: id })
		});
		const call = ['PilasterRunAnswer', 'PilasterPulse'].includes(name) ? 'ask' : 'send';
		return Effect.gen(function* () {
			const { handle } = yield* toolkit;
			const answers = yield* handle(`MarketApi_${name}_${call}`, { input } as never);
			const [last] = yield* Stream.runCollect(answers);
			return last;
		}).pipe(Effect.provide(layer), here);
	};
	const ada = yield* as('ada');
	const ended = (id: string, asker = ada) =>
		asker.PilasterRunAnswer({ id }).pipe(
			Effect.repeat({
				until: ({ stands }) => stands._tag === 'Ended',
				schedule: Schedule.spaced('20 millis')
			}),
			Effect.timeout('60 seconds'),
			Effect.raceFirst(Deferred.await(broken))
		);
	const stock = Effect.fn(function* (products: ReadonlyArray<Partial<Product> & { id: string }>) {
		const records = yield* here(ProductRecord);
		const created = yield* Effect.forEach(
			products,
			(product) => {
				const record = {
					name: `Product ${product.id}`,
					state: 'draft' as const,
					campaign: '',
					locked: false,
					secret: false,
					label: 'new',
					price: 1,
					...product,
					revision: 1,
					archived: false
				};
				const event = new ProductRecord.Created({ record, by: { id: 'ada', name: 'ada' } });
				return records.import(product.id, [event], { commandId: 'stock' });
			},
			{ concurrency: 50 }
		);
		yield* here(Effect.forEach(created, (receipt) => Products.projection.caughtUp(receipt)));
	});
	const openStall = Effect.fn(function* (id: string) {
		const stalls = yield* here(StallLog);
		const opened = new StallChanged({
			stall: { id, place: `Place ${id}`, open: true },
			by: { id: 'ada', name: 'ada' }
		});
		const receipt = yield* stalls.import(id, [opened], { commandId: 'open' });
		yield* here(Stalls.projection.caughtUp(receipt));
	});
	const rows = yield* here(Effect.map(RecordStore, ({ runs }) => runs));
	const heardOf = (id: string) =>
		here(
			Effect.map(
				Effect.flatMap(Heard, (heard) => heard.get(id)),
				Option.getOrElse(() => [])
			)
		);
	const causedBy = (command: string) =>
		here(
			Effect.map(
				Effect.flatMap(Caused, (caused) => caused.get(command)),
				Option.getOrElse(() => [])
			)
		);
	const keptOf = (id: string) =>
		here(Effect.flatMap(resources.aggregates[2], (runs) => runs.get(id)));
	const startedEarlier = (start: Partial<typeof PilasterRunStarted.Type> & { id: string }) => {
		const event = new PilasterRunStarted({
			by: { id: 'ada', name: 'ada' },
			resource: 'Products',
			action: 'PutOnSale',
			chosen: { ids: ['none'] },
			input: { campaign: start.id },
			...start
		});
		return here(
			Effect.gen(function* () {
				const runs = yield* resources.aggregates[2];
				yield* runs.import(start.id, [event], { commandId: start.id });
				yield* (yield* PilasterRunWork).start(start.id, {});
			})
		);
	};
	const deskOf = (id: string) =>
		here(Effect.flatMap(resources.aggregates[3], (desks) => desks.get(id)));
	const forget = (id: string) => here(Records.Desk.forget(id));
	return {
		time,
		deskOf,
		forget,
		people,
		directory,
		rows,
		keptOf,
		heardOf,
		causedBy,
		startedEarlier,
		panelOf,
		as,
		ada,
		tool,
		ended,
		stock,
		openStall
	};
});
