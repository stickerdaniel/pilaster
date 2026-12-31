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
	FieldClosed,
	RecordArchived,
	RecordMissing,
	RecordStore,
	RecordUnfit,
	snapshotOf
} from '#repo/source-domain';
import { Caller, pagesOf } from '#repo/ui';
import { ActingPerson, carry, holds, MayListBookings } from '../acting.ts';
import { GuardsLive, PeopleLive, Sessions } from '../acting-live.ts';
import { personWith } from '../ChoosePerson.ts';
import { Records } from '../records.ts';
import { Tables } from '../tables.ts';
import { besideThePage } from './beside-the-page.ts';
import { withRows } from './rows.ts';
import { PEOPLE, type Role } from './stall.ts';

const right = MayListBookings;
const Tickets = Admin.Choice({ free: 'Free', sold: 'For sale' });
const sold = { while: { tickets: ['sold'] } } as const;

const Event = Schema.Struct({
	id: Schema.String,
	name: Schema.String.check(Schema.isNonEmpty()),
	day: Schema.String.annotate({ admin: { kind: 'date' } }),
	tickets: Tickets,
	price: Schema.NullOr(Schema.Int),
	seats: Schema.NullOr(Schema.Int),
	contact: Schema.String
});
class EventOffered extends Domain.Event('EventOffered', snapshotOf(Event)) {}
class OfferEvent extends Domain.Command('OfferEvent', {
	middleware: [ActingPerson, right],
	input: {
		id: Schema.String,
		contact: Schema.String,
		price: Schema.optionalKey(Schema.NullOr(Schema.Int))
	},
	events: [EventOffered],
	rejects: [RecordMissing, RecordArchived, FieldClosed, RecordUnfit]
}) {}
class EventRecord extends Records.Aggregate('Event', {
	schema: Event,
	right,
	access: {
		price: {
			readOnly: ({ person, values }) =>
				person.teamIds.includes('trainees') ||
				(person.role === 'reception' && values.tickets === 'free')
		}
	},
	when: { price: { ...sold, needed: true }, seats: sold },
	commands: [OfferEvent],
	decide: {
		OfferEvent: (_, { contact, price }) => ({
			tickets: 'sold' as const,
			contact,
			...(price !== undefined && { price })
		})
	}
}) {}
const Offer = Admin.Action('Offer', {
	command: OfferEvent,
	right,
	on: EventRecord.schema,
	title: 'Offer',
	submit: 'Offer event',
	given: { id: 'id' }
});
class Events extends Records.Resource('Events', {
	from: EventRecord,
	right,
	title: 'name',
	list: ['name', 'tickets', 'price', 'seats'],
	editInList: ['name', 'tickets', 'price', 'seats'],
	actions: [Offer],
	copies: true
}) {}

const Fair = Schema.Struct({
	id: Schema.String,
	name: Schema.String.check(Schema.isNonEmpty()),
	tickets: Tickets,
	price: Schema.NullOr(Schema.Int),
	seats: Schema.NullOr(Schema.Int),
	stands: Schema.Boolean,
	fee: Schema.NullOr(Schema.Int)
});
class FairRecord extends Records.Aggregate('Fair', {
	schema: Fair,
	right,
	when: { price: { ...sold, needed: true }, seats: sold, fee: { while: { stands: [true] } } }
}) {}
class Fairs extends Records.Resource('Fairs', {
	from: FairRecord,
	right,
	title: 'name',
	sections: {
		Sale: { fields: ['price', 'seats'], otherwise: 'The fair is free.' },
		Stands: { fields: ['fee'], otherwise: '' }
	}
}) {}

const made = [Events, Fairs] as const;
const resources = Records.all(...made);
class Calendar extends Domain.Model('Calendar', resources) {}
class CalendarApi extends Domain.Api('CalendarApi', { model: Calendar }) {}
class CalendarAdmin extends Admin.Panel('CalendarAdmin', {
	serves: CalendarApi,
	resources: made
}) {}
const calendar = connect(CalendarApi);

const server = resources.guards.pipe(
	Layer.provideMerge(Calendar.layer(resources.layer)),
	Layer.provide(Domain.InMemory),
	Layer.provideMerge(Layer.mergeAll(GuardsLive, PeopleLive)),
	Layer.provideMerge(Layer.mergeAll(Tables.layer, Sessions.layer)),
	Layer.provideMerge(RecordStore.layerMemory)
);

const LANTERNS = {
	id: 'lanterns',
	name: 'Lantern evening',
	day: '2027-03-19',
	tickets: 'sold',
	price: 12,
	seats: 80,
	contact: 'Mila Hartwell'
} as const;
const free = { tickets: 'free', price: null, seats: null } as const;
const MARKET = { ...LANTERNS, ...free, id: 'market', name: 'Night market', price: 5 } as const;

type Changes = Partial<Omit<typeof Event.Type, 'id'>>;

export const openEvents = Effect.gen(function* () {
	const services = yield* Layer.build(server).pipe(
		Effect.provideService(References.MinimumLogLevel, 'Warn')
	);
	const { persons } = yield* Effect.provide(Tables, services);
	yield* persons.write(
		Object.values(PEOPLE).map((row) => ({ id: row.id, row, stream: 'script', seq: 1 }))
	);
	const saving = yield* Latch.make(true);
	const inProcess = Layer.effect(
		CalendarApi.Client,
		Effect.map(CalendarApi.Client, (client) => ({
			...client,
			UpdateEvent: Object.assign(
				(...sent: Parameters<typeof client.UpdateEvent>) =>
					saving.whenOpen(client.UpdateEvent(...sent)),
				client.UpdateEvent
			)
		}))
	).pipe(Layer.provide(besideThePage(CalendarApi, services)));
	const clientOf = (role: Role) =>
		Effect.map(
			Effect.provide(
				CalendarApi.clientInProcess,
				Layer.merge(
					Layer.succeedContext(services),
					carry(Effect.succeed(`${PEOPLE[role].id}:script`))
				)
			),
			(client) => withRows(client, CalendarApi, services)
		);
	const client = yield* clientOf('office');
	const asCaller = Layer.unwrap(
		Effect.map(Caller, ({ token }) => inProcess.pipe(Layer.provide(carry(token))))
	);
	const views = pagesOf(CalendarAdmin, {
		title: 'Events',
		fieldTypes,
		sources: calendar.sources(...made).pipe(Layer.provide(calendar.layer), Layer.provide(asCaller)),
		person: personWith,
		holds,
		account: ({ name }) => ({ name, detail: 'Events' })
	});
	yield* client.CreateEvent(LANTERNS);
	yield* client.CreateEvent({ ...LANTERNS, ...free, id: 'garden', name: 'Garden day' });
	const records = yield* Effect.provide(EventRecord, services);
	const record = { ...MARKET, revision: 1, archived: false };
	const { id, name } = PEOPLE.office;
	const receipt = yield* records.import(
		MARKET.id,
		[new EventRecord.Created({ record, by: { id, name } })],
		{ commandId: 'old market' }
	);
	yield* Effect.provide(Events.projection.caughtUp(receipt), services);
	yield* client.CreateFair({
		id: 'spring',
		name: 'Spring fair',
		...free,
		stands: false,
		fee: null
	});
	const detailsOf = (id: string) =>
		Effect.map(client.EventDetails({ id }), (details) => details?.record);
	const change = Effect.fn(function* (id: string, changes: Changes, role: Role) {
		const other = yield* clientOf(role);
		const now = yield* detailsOf(id);
		yield* other.UpdateEvent({ id, revision: now?.revision ?? 0, changes });
	}, Effect.scoped);
	return { views, change, stored: detailsOf, saving };
});
