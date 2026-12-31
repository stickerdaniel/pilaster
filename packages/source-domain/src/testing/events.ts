import * as Domain from '@alchemy.run/domain';
import * as InMemory from '@alchemy.run/domain/InMemory';
import * as Effect from 'effect/Effect';
import * as Headers from 'effect/http/Headers';
import * as Layer from 'effect/Layer';
import * as References from 'effect/References';
import * as RpcMiddleware from 'effect/rpc/RpcMiddleware';
import * as Schedule from 'effect/Schedule';
import * as Schema from 'effect/Schema';
import { WorkflowEngine } from 'effect/workflow';
import * as Admin from '#repo/core/internal';
import { FileStore } from '../files/index.ts';
import {
	connect,
	FieldClosed,
	RecordArchived,
	RecordMissing,
	recordsOf,
	RecordStore,
	RecordUnfit,
	snapshotOf
} from '../index.ts';
import { makeBucket } from './tools.ts';

const Someone = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	lacks: Schema.Array(Schema.String)
});
type Someone = typeof Someone.Type;

class Asker extends Domain.RequestContext<Asker>()('Events/Asker', Someone) {}
class NotAllowed extends Schema.TaggedError<NotAllowed>()('NotAllowed', { right: Schema.String }) {}
const needs = { error: NotAllowed };
export class SignedIn extends RpcMiddleware.Service<SignedIn, { provides: Asker }>()('SignedIn', {
	...needs,
	requiredForClient: true
}) {}
class MayOpen extends RpcMiddleware.Service<MayOpen, { requires: Asker }>()('MayOpen', needs) {}
export class MayPlan extends RpcMiddleware.Service<MayPlan, { requires: Asker }>()(
	'MayPlan',
	needs
) {}

const holds =
	({ lacks }: Someone) =>
	({ key }: Admin.Right) =>
		!lacks.includes(key);
export const Records = recordsOf({ session: SignedIn, person: Asker, holds });

const opens = { list: SignedIn, record: MayOpen };
const guards = [SignedIn, MayPlan] as const;
const Named = {
	id: Schema.String,
	name: Schema.String.check(Schema.isNonEmpty())
};
const Tickets = Admin.Choice({ free: 'Free', sold: 'For sale', invited: 'By invitation' });
const seldom = <const F extends string>(field: F) => ({
	hidden: ({ person }: { readonly person: Someone }) => person.lacks.includes(`see ${field}`),
	readOnly: ({ person }: { readonly person: Someone }) => person.lacks.includes(`write ${field}`)
});

export class MakerRecord extends Records.Aggregate('Maker', {
	schema: Schema.Struct({ ...Named, secret: Schema.Boolean }),
	right: MayPlan,
	sees: ({ lacks }) => (lacks.includes('secrets') ? { secret: false } : {})
}) {}
class Makers extends Records.Resource('Makers', {
	from: MakerRecord,
	right: opens,
	title: 'name'
}) {}

const Event = Schema.Struct({
	...Named,
	tickets: Tickets,
	price: Schema.NullOr(Schema.Int),
	seats: Schema.NullOr(Schema.Int).pipe(Schema.withDecodingDefaultKey(Effect.succeed(50))),
	pay: Schema.NullOr(Admin.Choice({ cash: 'Cash', card: 'By card' })),
	account: Schema.String.pipe(Schema.withDecodingDefaultKey(Effect.succeed(''))),
	makerId: Schema.NullOr(Schema.String.pipe(Admin.refersTo(() => MakerRecord.schema)))
});
class EventFreed extends Domain.Event('EventFreed', snapshotOf(Event)) {}
class EventPriced extends Domain.Event('EventPriced', snapshotOf(Event)) {}
const rejects = [RecordMissing, RecordArchived, FieldClosed, RecordUnfit] as const;
class FreeEvent extends Domain.Command('FreeEvent', {
	middleware: guards,
	input: { id: Schema.String },
	events: [EventFreed],
	rejects
}) {}
class PriceEvent extends Domain.Command('PriceEvent', {
	middleware: guards,
	input: { id: Schema.String, to: Schema.Int },
	events: [EventPriced],
	rejects
}) {}
class EventRecord extends Records.Aggregate('Event', {
	schema: Event,
	right: MayPlan,
	access: {
		tickets: seldom('tickets'),
		price: seldom('price'),
		seats: seldom('seats'),
		pay: seldom('pay'),
		account: seldom('account'),
		makerId: seldom('makerId')
	},
	when: {
		account: { while: { pay: ['card'] } },
		price: { while: { tickets: ['sold'] }, needed: true },
		seats: { while: { tickets: ['sold'] } },
		pay: { while: { tickets: ['sold'] } },
		makerId: { while: { tickets: ['sold', 'invited'] } }
	},
	commands: [FreeEvent, PriceEvent],
	decide: {
		FreeEvent: (event) => ({ ...event, tickets: 'free' as const }),
		PriceEvent: (_, { to }) => ({ price: to })
	}
}) {}
const Price = Admin.Action('PriceEvent', {
	command: PriceEvent,
	right: MayPlan,
	on: EventRecord.schema,
	title: 'Price',
	many: true,
	titleOfMany: (count) => `Price ${count} events`,
	given: { id: 'id' }
});
const Free = Admin.Action('FreeEvent', {
	command: FreeEvent,
	right: MayPlan,
	on: EventRecord.schema,
	title: 'Free',
	many: true,
	titleOfMany: (count) => `Free ${count} events`,
	given: { id: 'id' }
});
export class Events extends Records.Resource('Events', {
	from: EventRecord,
	right: opens,
	title: 'name',
	list: ['name', 'tickets', 'price', 'seats'],
	search: ['name', 'account'],
	filters: ['tickets', 'price'],
	sorts: ['id', 'price'],
	actions: [Price, Free],
	exports: SignedIn,
	imports: { right: MayPlan, by: 'name' }
}) {}

const Coupon = Schema.Struct({
	...Named,
	state: Admin.Choice({ active: 'Active', stopped: 'Stopped' }).pipe(
		Schema.withDecodingDefaultKey(Effect.succeed('active' as const))
	),
	reason: Schema.NullOr(Schema.String)
});
const closed = { readOnly: () => true };
class CouponStopped extends Domain.Event('CouponStopped', snapshotOf(Coupon)) {}
class CouponStarted extends Domain.Event('CouponStarted', snapshotOf(Coupon)) {}
class StopCoupon extends Domain.Command('StopCoupon', {
	middleware: guards,
	input: { id: Schema.String, why: Schema.String },
	events: [CouponStopped],
	rejects
}) {}
class StartCoupon extends Domain.Command('StartCoupon', {
	middleware: guards,
	input: { id: Schema.String },
	events: [CouponStarted],
	rejects
}) {}
class CouponRecord extends Records.Aggregate('Coupon', {
	schema: Coupon,
	right: MayPlan,
	access: { state: closed, reason: closed },
	when: { reason: { while: { state: ['stopped'] } } },
	commands: [StopCoupon, StartCoupon],
	decide: {
		StopCoupon: (_, { why }) => ({ state: 'stopped' as const, reason: why }),
		StartCoupon: () => ({ state: 'active' as const })
	}
}) {}
class Coupons extends Records.Resource('Coupons', {
	from: CouponRecord,
	right: opens,
	title: 'name'
}) {}

const Show = Schema.Struct({ ...Named, tickets: Tickets, price: Schema.NullOr(Schema.Int) });
class ShowOffered extends Domain.Event('ShowOffered', snapshotOf(Show)) {}
class OfferShow extends Domain.Command('OfferShow', {
	middleware: guards,
	input: { id: Schema.String, tickets: Tickets, price: Show.fields.price },
	events: [ShowOffered],
	rejects
}) {}
class ShowRecord extends Records.Aggregate('Show', {
	schema: Show,
	right: MayPlan,
	access: { price: { readOnly: ({ values }) => values.tickets === 'free' } },
	when: { price: { while: { tickets: ['sold'] }, needed: true } },
	commands: [OfferShow],
	decide: { OfferShow: (_, { tickets, price }) => ({ tickets, price }) }
}) {}
class Shows extends Records.Resource('Shows', {
	from: ShowRecord,
	right: opens,
	title: 'name'
}) {}

class TourRecord extends Records.Aggregate('Tour', {
	schema: Schema.Struct({
		...Named,
		scope: Admin.Choice({ regional: 'Regional', national: 'National' }),
		region: Schema.NullOr(Schema.String),
		guide: Admin.Languages({ en: 'English', de: 'German' }).text(Schema.String),
		stops: Admin.Parts(Schema.Struct({ ...Named, price: Schema.Int }), { title: 'name' })
	}),
	right: MayPlan,
	sees: ({ lacks }) => (lacks.includes('everywhere') ? { region: 'north' } : {}),
	access: { region: seldom('region') },
	when: {
		region: { while: { scope: ['regional'] }, needed: true },
		guide: { while: { scope: ['regional'] } },
		stops: { while: { scope: ['regional'] } }
	}
}) {}
class Tours extends Records.Resource('Tours', {
	from: TourRecord,
	right: opens,
	title: 'name'
}) {}

class FilmRecord extends Records.Aggregate('Film', {
	schema: Schema.Struct({
		...Named,
		tickets: Tickets,
		trailer: Schema.NullOr(Admin.Attachment({ accept: ['video/mp4'], most: '20 MB' }))
	}),
	right: MayPlan,
	access: {
		trailer: {
			readOnly: ({ person, values }) =>
				values.tickets === 'free' || person.lacks.includes('write trailer')
		}
	},
	when: { trailer: { while: { tickets: ['sold'] }, needed: true } }
}) {}
class Films extends Records.Resource('Films', {
	from: FilmRecord,
	right: opens,
	title: 'name'
}) {}

class StandRecord extends Records.Link('Stand', {
	schema: Schema.Struct({
		event: Schema.String.pipe(Admin.refersTo(() => EventRecord.schema)),
		maker: Schema.String.pipe(Admin.refersTo(() => MakerRecord.schema)),
		paid: Schema.Boolean,
		fee: Schema.NullOr(Schema.Int),
		note: Schema.String.pipe(Schema.withDecodingDefaultKey(Effect.succeed('')))
	}),
	between: ['event', 'maker'],
	right: MayPlan,
	access: { paid: seldom('paid'), fee: seldom('fee') },
	when: { fee: { while: { paid: [true] }, needed: true } }
}) {}
class Stands extends Records.Resource('Stands', { from: StandRecord, right: opens }) {}

const Outing = Schema.Struct({
	...Named,
	kind: Admin.Choice({ trip: 'A trip', camp: 'A camp', lesson: 'A lesson' }),
	place: Admin.Choice({ house: 'In the house', lake: 'At the lake', town: 'In town' }),
	covered: Schema.Boolean,
	fee: Schema.Int,
	size: Schema.NullOr(Admin.Choice({ small: 'Small', big: 'Big' })),
	room: Schema.NullOr(Schema.String),
	plan: Schema.NullOr(Admin.Attachment({ accept: ['image/png'], most: '1 MB' }))
});
class OutingTaught extends Domain.Event('OutingTaught', snapshotOf(Outing)) {}
class TeachOuting extends Domain.Command('TeachOuting', {
	middleware: guards,
	input: { id: Schema.String },
	events: [OutingTaught],
	rejects
}) {}
class OutingRecord extends Records.Aggregate('Outing', {
	schema: Outing,
	right: MayPlan,
	access: {
		place: { readOnly: ({ person }) => person.lacks.includes('write place') },
		fee: { hidden: ({ person }) => person.lacks.includes('see fee') },
		plan: { readOnly: ({ values }) => values.kind !== 'lesson' }
	},
	when: {
		place: { while: { kind: ['trip', 'camp'] }, else: 'house' },
		covered: { while: { kind: ['trip', 'camp'] }, else: true },
		fee: { while: { kind: ['trip', 'camp'] }, else: 0 },
		size: { while: { place: ['lake', 'town'] }, needed: true, else: 'small' },
		room: { while: { place: ['house'] } },
		plan: { while: { place: ['house'] } }
	},
	commands: [TeachOuting],
	decide: { TeachOuting: (outing) => ({ ...outing, kind: 'lesson' as const }) }
}) {}
export class Outings extends Records.Resource('Outings', {
	from: OutingRecord,
	right: opens,
	title: 'name',
	imports: { right: MayPlan, by: 'name' }
}) {}

class HelpRecord extends Records.Link('Help', {
	schema: Schema.Struct({
		outing: Schema.String.pipe(Admin.refersTo(() => OutingRecord.schema)),
		maker: Schema.String.pipe(Admin.refersTo(() => MakerRecord.schema)),
		paid: Schema.Boolean,
		pay: Admin.Choice({ none: 'Nothing', half: 'Half', full: 'All of it' }),
		note: Schema.NullOr(Schema.String)
	}),
	between: ['outing', 'maker'],
	right: MayPlan,
	access: { note: { readOnly: ({ values }) => !values.paid } },
	when: {
		pay: { while: { paid: [true] }, else: 'none' },
		note: { while: { paid: [true] }, else: 'A gift' }
	}
}) {}
class Helps extends Records.Resource('Helps', { from: HelpRecord, right: opens }) {}

const resources = Records.all(Makers, Events, Coupons, Shows, Films, Tours, Stands, Outings, Helps);
class Planning extends Domain.Model('Planning', resources) {}
export class PlanningApi extends Domain.Api('PlanningApi', { model: Planning }) {}
connect(PlanningApi);

const allow = (right: Admin.Right) =>
	Effect.fn(function* <A, E, R>(effect: Effect.Effect<A, E, R>) {
		const asker = yield* Asker;
		return yield* holds(asker)(right) ? effect : new NotAllowed({ right: right.key });
	});

export const openEvents = Effect.fn(function* ({
	store = RecordStore.layerMemory,
	host
}: {
	readonly store?: Layer.Layer<RecordStore, unknown>;
	readonly host?: ReturnType<typeof InMemory.make>['layer'];
} = {}) {
	const people = new Map<string, Someone>();
	const rights = Layer.mergeAll(
		Layer.succeed(SignedIn, (effect, { headers }) => {
			const asker = people.get(headers['person'] ?? '');
			return asker
				? Effect.provideService(effect, Asker, asker)
				: Effect.fail(new NotAllowed({ right: SignedIn.key }));
		}),
		Layer.succeed(MayOpen, allow(MayOpen)),
		Layer.succeed(MayPlan, allow(MayPlan)),
		Layer.succeed(Records.People, { now: (id) => Effect.succeed(people.get(id) ?? null) })
	);
	const context = yield* Layer.build(
		resources.guards.pipe(
			Layer.provideMerge(Planning.layer(resources.layer)),
			Layer.provide(host ? Layer.empty : WorkflowEngine.layerMemory),
			Layer.provide(host ?? InMemory.make().layer),
			Layer.provide(Layer.succeed(FileStore, makeBucket().store)),
			Layer.provideMerge(store),
			Layer.provideMerge(rights)
		)
	).pipe(Effect.provideService(References.MinimumLogLevel, 'Warn'));
	const here = <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.provide(effect, context);
	const as = (id: string, ...lacks: readonly string[]) => {
		people.set(id, { id, name: `${id[0]?.toUpperCase()}${id.slice(1)}`, lacks });
		const carried = RpcMiddleware.layerClient(SignedIn, ({ request, next }) =>
			next({ ...request, headers: Headers.set(request.headers, 'person', id) })
		);
		return here(Effect.provide(PlanningApi.clientInProcess, carried));
	};
	const ada = yield* as('ada');
	const heldBefore = Effect.fn(function* (event: Partial<typeof Event.Type> & { id: string }) {
		const records = yield* here(EventRecord);
		const record = {
			name: event.id,
			tickets: 'free' as const,
			price: null,
			seats: null,
			pay: null,
			account: '',
			makerId: null,
			...event,
			revision: 1,
			archived: false
		};
		const created = new EventRecord.Created({ record, by: { id: 'ada', name: 'Ada' } });
		const receipt = yield* records.import(event.id, [created], { commandId: `old ${event.id}` });
		yield* here(Events.projection.caughtUp(receipt));
	});
	const bring = (rows: Parameters<typeof EventRecord.bring>[0]) =>
		here(EventRecord.bring(rows, { commandId: 'move' }));
	const bringOutings = (rows: readonly object[]) =>
		here(
			Effect.provideService(
				OutingRecord.bring(rows as never, { commandId: 'move outings' }),
				FileStore,
				makeBucket().store
			)
		);
	const bringHelp = (links: Parameters<typeof HelpRecord.bring>[0]) =>
		here(HelpRecord.bring(links, { commandId: 'move help' }));
	const ended = (id: string, client: typeof ada = ada) =>
		client.PilasterRunAnswer({ id }).pipe(
			Effect.repeat({
				until: ({ stands }) => stands._tag === 'Ended',
				schedule: Schedule.spaced('20 millis')
			}),
			Effect.timeout('60 seconds')
		);
	return { ada, as, heldBefore, bring, bringOutings, bringHelp, ended };
});
