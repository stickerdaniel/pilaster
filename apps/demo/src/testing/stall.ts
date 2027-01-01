import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Latch from 'effect/Latch';
import * as Layer from 'effect/Layer';
import * as References from 'effect/References';
import * as Schema from 'effect/Schema';
import * as Admin from '#repo/core';
import { fieldTypes } from '#repo/fields';
import {
	connect,
	RecordArchived,
	RecordMissing,
	RecordStore,
	RecordUnfit,
	snapshotOf
} from '#repo/source-domain';
import { Caller, pagesOf } from '#repo/ui';
import { ActingPerson, carry, holds, MayChangeRooms, MayListBookings } from '../acting.ts';
import { GuardsLive, PeopleLive, Sessions } from '../acting-live.ts';
import { personWith } from '../ChoosePerson.ts';
import { Records } from '../records.ts';
import { Tables } from '../tables.ts';
import { besideThePage } from './beside-the-page.ts';
import { withRows } from './rows.ts';

export const PEOPLE = {
	office: { id: '1', name: 'Arlo Ashdown', role: 'office', teamIds: [] },
	reception: { id: '10', name: 'Bea Birch', role: 'reception', teamIds: [] },
	trainee: { id: '11', name: 'Cem Cole', role: 'office', teamIds: ['trainees'] }
} as const;
export type Role = keyof typeof PEOPLE;

const Languages = Admin.Languages({ en: 'English', de: 'German' });
export const LASTING = 'The buyers got a mail with the new day.';
export const PAINTED = 'The old text is painted over.';

const Maker = Schema.Struct({ id: Schema.String, name: Schema.String, secret: Schema.Boolean });
class MakerRecord extends Records.Aggregate('Maker', {
	schema: Maker,
	right: MayListBookings,
	sees: ({ role }) => (role === 'office' ? {} : { secret: false })
}) {}

class Makers extends Records.Resource('Makers', {
	from: MakerRecord,
	right: MayListBookings,
	title: 'name'
}) {}

const Good = Schema.Struct({
	id: Schema.String,
	name: Schema.String.check(Schema.isNonEmpty()),
	price: Schema.Int,
	amount: Schema.Int,
	about: Languages.text(Schema.String),
	makerId: Schema.String.pipe(Admin.refersTo(() => MakerRecord.schema)),
	besideIds: Schema.Array(Schema.String.pipe(Admin.refersTo(() => MakerRecord.schema))).annotate({
		title: 'Beside'
	}),
	packets: Admin.Parts(
		Schema.Struct({
			id: Schema.String,
			name: Schema.String.check(Schema.isNonEmpty()),
			price: Schema.Int
		}),
		{ title: 'name' }
	),
	facts: Admin.Entries({ most: 10 }),
	day: Schema.String.check(Schema.isNonEmpty()).pipe(Admin.lasting(LASTING)),
	margin: Schema.Int,
	status: Admin.Choice({ off: 'Off sale', on: 'On sale' }),
	discount: Schema.NullOr(Schema.Int)
}).check(
	Schema.makeFilter(
		({ price, amount }) =>
			amount <= 100 ||
			price >= 20 || { path: ['price'], issue: 'A large amount costs at least 20.' }
	)
);

const own = {
	middleware: [ActingPerson, MayListBookings],
	input: { id: Schema.String },
	rejects: [RecordMissing, RecordArchived, RecordUnfit]
} as const;

class GoodPutOnSale extends Domain.Event('GoodPutOnSale', snapshotOf(Good)) {}
class PutOnSale extends Domain.Command('PutOnSale', { ...own, events: [GoodPutOnSale] }) {}
class GoodTakenOffSale extends Domain.Event('GoodTakenOffSale', snapshotOf(Good)) {}
class TakeOffSale extends Domain.Command('TakeOffSale', {
	...own,
	middleware: [ActingPerson, MayChangeRooms],
	events: [GoodTakenOffSale]
}) {}

class GoodRecord extends Records.Aggregate('Good', {
	schema: Good,
	right: MayListBookings,
	access: {
		margin: { hidden: ({ person }) => person.role === 'reception' },
		price: { readOnly: ({ values }) => (values.price ?? 0) >= 1000 },
		discount: { hidden: ({ person }) => person.teamIds.includes('trainees') }
	},
	when: { discount: { while: { status: ['on'] } } },
	commands: [PutOnSale, TakeOffSale],
	decide: {
		PutOnSale: () => ({ status: 'on' as const }),
		TakeOffSale: () => ({ status: 'off' as const })
	}
}) {}

const TakenOff = Admin.Action('TakeOffSale', {
	command: TakeOffSale,
	right: MayChangeRooms,
	on: GoodRecord.schema,
	title: 'Take off sale',
	done: 'taken off sale',
	when: { status: ['on'] },
	sets: { status: 'off' },
	given: { id: 'id' },
	undoneBy: PutOnSale
});

const PutOn = Admin.Action('PutOnSale', {
	command: PutOnSale,
	right: MayListBookings,
	on: GoodRecord.schema,
	title: 'Put on sale',
	done: 'put on sale',
	when: { status: ['off'] },
	sets: { status: 'on' },
	given: { id: 'id' },
	undoneBy: TakeOffSale
});

class Goods extends Records.Resource('Goods', {
	from: GoodRecord,
	right: MayListBookings,
	title: 'name',
	list: ['name', 'price', 'amount', 'day', 'status'],
	actions: [PutOn, TakenOff]
}) {}

const Sign = Schema.Struct({
	id: Schema.String,
	text: Schema.String.check(Schema.isNonEmpty()).pipe(Admin.lasting(PAINTED))
});
class SignWritten extends Domain.Event('SignWritten', snapshotOf(Sign)) {}
class WriteSign extends Domain.Command('WriteSign', {
	middleware: [ActingPerson, MayListBookings],
	input: { id: Schema.String, text: Sign.fields.text },
	events: [SignWritten],
	rejects: [RecordMissing, RecordArchived, RecordUnfit]
}) {}
class SignRecord extends Records.Aggregate('Sign', {
	schema: Sign,
	right: MayListBookings,
	commands: [WriteSign],
	decide: { WriteSign: (_, { text }) => ({ text }) }
}) {}
class Signs extends Records.Resource('Signs', {
	from: SignRecord,
	right: MayListBookings,
	title: 'text',
	update: Admin.Action('WriteSign', {
		command: WriteSign,
		right: MayListBookings,
		on: SignRecord.schema,
		title: 'Write',
		given: { id: 'id' }
	})
}) {}

const resources = Records.all(Goods, Makers, Signs);
class PriceNews extends Domain.Policy('PriceNews', {
	from: GoodRecord,
	on: [GoodRecord.Updated]
}) {}
class Stall extends Domain.Model('Stall', {
	...resources,
	policies: [...resources.policies, PriceNews]
}) {}
class StallApi extends Domain.Api('StallApi', { model: Stall }) {}
class StallAdmin extends Admin.Panel('StallAdmin', {
	serves: StallApi,
	resources: [Goods, Makers, Signs],
	leftOut: [SignRecord.Update]
}) {}
const stall = connect(StallApi);

export const HINGE = {
	id: 'hinge',
	name: 'Hinge',
	price: 14,
	amount: 5,
	about: { en: 'A plain hinge', de: 'Ein Scharnier' },
	makerId: 'acme',
	besideIds: ['acme'],
	packets: [
		{ id: 'box', name: 'Box', price: 2 },
		{ id: 'bag', name: 'Bag', price: 3 },
		{ id: 'tin', name: 'Tin', price: 4 }
	],
	facts: [
		{ key: 'Colour', value: 'Red' },
		{ key: 'Weight', value: '20 g' }
	],
	day: '2027-01-04',
	margin: 3,
	status: 'off',
	discount: null
} as const;

export const openStall = Effect.fn(function* (
	store: Layer.Layer<RecordStore> = RecordStore.layerMemory
) {
	const news: number[] = [];
	const priceNews = PriceNews.toLayer(
		Effect.succeed(({ event }) => Effect.sync(() => void news.push(event.record.price)))
	);
	const services = yield* Layer.build(
		resources.guards.pipe(
			Layer.provideMerge(Stall.layer(Layer.mergeAll(resources.layer, priceNews))),
			Layer.provide(Domain.InMemory),
			Layer.provide(PeopleLive),
			Layer.provideMerge(GuardsLive),
			Layer.provideMerge(Layer.mergeAll(Tables.layer, Sessions.layer)),
			Layer.provideMerge(store)
		)
	).pipe(Effect.provideService(References.MinimumLogLevel, 'Warn'));
	const { persons } = yield* Effect.provide(Tables, services);
	let seq = 0;
	const rank = Effect.fn(function* (role: Role, now: (typeof PEOPLE)[Role]['role'] | 'caretaker') {
		const row = { ...PEOPLE[role], role: now };
		yield* persons.write([{ id: row.id, row, stream: 'script', seq: (seq += 1) }]);
	});
	yield* Effect.forEach(Object.keys(PEOPLE) as readonly Role[], (role) =>
		rank(role, PEOPLE[role].role)
	);
	const inProcess = besideThePage(StallApi, services);
	const clientFor = (role: Role) =>
		Effect.provide(
			StallApi.clientInProcess,
			Layer.merge(
				Layer.succeedContext(services),
				carry(Effect.succeed(`${PEOPLE[role].id}:script`))
			)
		).pipe(Effect.map((client) => withRows(client, StallApi, services)));
	const clients = {
		office: yield* clientFor('office'),
		reception: yield* clientFor('reception'),
		trainee: yield* clientFor('trainee')
	};
	const client = clients.office;
	const line = yield* Latch.make(true);
	let last: Effect.Success<ReturnType<typeof client.GoodDetails>> | undefined;
	let isBehind = false;
	const fallBehind = Effect.sync(() => void (isBehind = true));
	const sent: Array<string | undefined> = [];
	let lost = 0;
	const loseAnswers = (times: number) => Effect.sync(() => void (lost = times));
	const asCaller = Layer.unwrap(
		Effect.map(Caller, ({ token }) =>
			Layer.effect(
				StallApi.Client,
				Effect.map(StallApi.Client, (all) => ({
					...all,
					GoodDetails: (...asked: Parameters<typeof all.GoodDetails>) =>
						isBehind && last
							? Effect.succeed(last)
							: Effect.tap(all.GoodDetails(...asked), (good) =>
									Effect.sync(() => void (last = good))
								),
					UpdateGood: (...[input, options]: Parameters<typeof all.UpdateGood>) =>
						Effect.gen(function* () {
							sent.push(options?.commandId);
							lost -= 1;
							const isLost = lost >= 0;
							yield* Latch.await(line);
							const answer = yield* all.UpdateGood(input, options);
							return isLost ? yield* Effect.never : answer;
						})
				}))
			).pipe(Layer.provide(inProcess), Layer.provide(carry(token)))
		)
	);
	const views = pagesOf(StallAdmin, {
		title: 'Stall',
		fieldTypes,
		sources: stall
			.sources(Goods, Makers, Signs)
			.pipe(Layer.provide(stall.layer), Layer.provide(asCaller)),
		person: personWith,
		holds,
		account: ({ name }) => ({ name, detail: 'Stall' })
	});
	for (const [id, name] of [
		['acme', 'ACME'],
		['brio', 'Brio'],
		['zeta', 'Zeta']
	] as const) {
		const { commits } = yield* client.CreateMaker({ id, name, secret: false });
		yield* client.MakerDetails({ id }, { atLeast: commits });
	}
	const found = (commits?: Parameters<typeof client.GoodDetails>[1]) =>
		Effect.flatMap(client.GoodDetails({ id: 'hinge' }, commits), (good) =>
			good ? Effect.succeed(good) : Effect.die(new Error('no good'))
		);
	const { commits } = yield* client.CreateGood(HINGE);
	yield* found({ atLeast: commits });
	const signed = yield* client.CreateSign({ id: 'sign', text: 'Open' });
	yield* client.SignDetails({ id: 'sign' }, { atLeast: signed.commits });
	type Changes = Parameters<typeof client.UpdateGood>[0]['changes'];
	const change = (changes: Changes, role: Role = 'reception') =>
		Effect.gen(function* () {
			const { record } = yield* found();
			const { commits, reply } = yield* clients[role].UpdateGood({
				id: 'hinge',
				revision: record.revision ?? 0,
				changes
			});
			yield* found({ atLeast: commits });
			return reply;
		});
	return { client, clients, views, rank, change, found, line, fallBehind, loseAnswers, sent, news };
});
