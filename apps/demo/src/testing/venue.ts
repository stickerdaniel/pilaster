import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Latch from 'effect/Latch';
import * as Layer from 'effect/Layer';
import * as Redacted from 'effect/Redacted';
import * as References from 'effect/References';
import * as Schema from 'effect/Schema';
import * as Admin from '#repo/core';
import { fieldTypes } from '#repo/fields';
import {
	connect,
	RecordMissing,
	RecordStore,
	RecordTaken,
	ReferenceRefused,
	snapshotOf
} from '#repo/source-domain';
import { FileStore, type FileHead } from '#repo/source-domain/files';
import { Caller, pagesOf, queriesOf } from '#repo/ui';
import { acting, ActingPerson, carry, holds, MayCreate, MayOpenRooms } from '../acting.ts';
import { GuardsLive, PeopleLive, Sessions } from '../acting-live.ts';
import { personWith } from '../ChoosePerson.ts';
import { Records } from '../records.ts';
import { Tables } from '../tables.ts';
import { besideThePage } from './beside-the-page.ts';
import { withRows } from './rows.ts';

const PEOPLE = {
	office: { id: '1', name: 'Arlo Ashdown', role: 'office', teamIds: [] },
	reception: { id: '10', name: 'Bea Birch', role: 'reception', teamIds: [] },
	caretaker: { id: '26', name: 'Dana Dale', role: 'caretaker', teamIds: [] }
} as const;
export type Role = keyof typeof PEOPLE;

const Filled = Schema.String.check(Schema.isNonEmpty());
const aTime = { admin: { kind: 'dateTime' } } as const;

const Location = Schema.Struct({ id: Schema.String, name: Filled, secret: Schema.Boolean });

class LocationRecord extends Records.Aggregate('Location', {
	schema: Location,
	right: MayCreate,
	sees: ({ role }) => (role === 'office' ? {} : { secret: false })
}) {}

class NameTaken extends Domain.Event('NameTaken', { id: Schema.String }) {}

class LocationName extends Domain.Aggregate('LocationName', {
	id: Schema.String,
	state: Schema.NullOr(Schema.String),
	initial: null,
	events: [NameTaken],
	evolve: { NameTaken: (_, { id }) => id }
}) {}

class AddLocation extends Domain.Command('AddLocation', {
	middleware: [ActingPerson, MayCreate],
	input: Location.fields,
	events: [LocationRecord.Created, NameTaken],
	rejects: [RecordTaken],
	reply: { location: Schema.NullOr(LocationRecord.schema) }
}) {}

class LocationAddition extends Domain.Decision(AddLocation, {
	reads: { location: LocationRecord, name: LocationName },
	keyOf: ({ id, name }) => ({ location: id, name: name.trim().toLowerCase() }),
	decide: Effect.fn(function* ({ location, name }, input) {
		if (name.state !== null) return yield* new RecordTaken({ field: 'name', id: name.state });
		const record = { ...input, revision: 1, archived: false };
		return [
			location.record(new LocationRecord.Created({ record, by: yield* acting })),
			name.record(new NameTaken({ id: input.id }))
		];
	}),
	reply: (_, [created]) => ({
		location:
			created && 'record' in created ? { ...created.record, addedAt: 0, changedAt: 0 } : null
	})
}) {}

class CreateLocation extends Admin.Action('Create', {
	command: AddLocation,
	right: MayCreate,
	title: 'New location',
	submit: 'Create location',
	given: { id: Admin.NewId },
	saves: ({ location }) => location
}) {}

class Locations extends Records.Resource('Locations', {
	from: LocationRecord,
	right: MayOpenRooms,
	title: 'name',
	create: CreateLocation
}) {}

const Room = Schema.Struct({
	id: Schema.String,
	name: Filled,
	locationId: Schema.NullOr(Schema.String.pipe(Admin.refersTo(() => LocationRecord.schema))),
	seats: Schema.Int,
	floor: Schema.String,
	phone: Schema.String,
	colour: Schema.String,
	key: Schema.String,
	lift: Schema.Boolean
});

class RoomRecord extends Records.Aggregate('Room', { schema: Room, right: MayCreate }) {}

class Rooms extends Records.Resource('Rooms', {
	from: RoomRecord,
	right: MayOpenRooms,
	title: 'name'
}) {}

const Sponsor = Schema.Struct({
	id: Schema.String.check(Schema.isPattern(/^[a-z]+$/)).annotate({
		title: 'ID',
		admin: { as: 'id' }
	}),
	name: Filled,
	roomId: Schema.NullOr(Schema.String.pipe(Admin.refersTo(() => RoomRecord.schema))),
	partnerId: Schema.NullOr(
		Schema.String.pipe(Admin.refersTo((): Admin.RecordSchema => SponsorRecord.schema))
	)
});

class SponsorRecord extends Records.Aggregate('Sponsor', { schema: Sponsor, right: MayCreate }) {}

class CreateSponsor extends Admin.Action('Create', {
	command: SponsorRecord.Create,
	right: MayCreate,
	title: 'New sponsor',
	submit: 'Create sponsor',
	saves: ({ record }) => record,
	answer: ({ record }) => ({ title: 'Sponsor made', values: { ID: record?.id ?? 'none' } })
}) {}

class Sponsors extends Records.Resource('Sponsors', {
	from: SponsorRecord,
	right: MayOpenRooms,
	title: 'name',
	create: CreateSponsor
}) {}

const Talk = Schema.Struct({
	id: Schema.String,
	title: Filled,
	locationId: Schema.NullOr(Schema.String.pipe(Admin.refersTo(() => LocationRecord.schema)))
});

const Event = Schema.Struct({
	id: Schema.String,
	title: Filled,
	locationId: Schema.NullOr(Schema.String.pipe(Admin.refersTo(() => LocationRecord.schema))),
	roomId: Schema.NullOr(Schema.String.pipe(Admin.refersTo(() => RoomRecord.schema))),
	rainId: Schema.NullOr(
		Schema.String.pipe(Admin.refersTo(() => LocationRecord.schema, { create: false }))
	).annotate({ title: 'Location for rain' }),
	sponsorIds: Schema.Array(Schema.String.pipe(Admin.refersTo(() => SponsorRecord.schema))),
	start: Schema.Int.annotate(aTime),
	end: Schema.Int.annotate(aTime),
	talks: Admin.Parts(Talk, { title: 'title' }),
	poster: Schema.NullOr(Admin.Attachment({ accept: ['application/pdf'], most: '5 MB' })),
	note: Schema.String
});

class EventMoved extends Domain.Event('EventMoved', snapshotOf(Event)) {}
class MoveEvent extends Domain.Command('MoveEvent', {
	middleware: [ActingPerson, MayOpenRooms],
	input: { id: Schema.String, locationId: Event.fields.locationId },
	events: [EventMoved],
	rejects: [RecordMissing, ReferenceRefused]
}) {}

class EventRecord extends Records.Aggregate('Event', {
	schema: Event,
	right: MayOpenRooms,
	commands: [MoveEvent],
	decide: { MoveEvent: (_, { locationId }) => ({ locationId }) }
}) {}

class Move extends Admin.Action('Move', {
	command: MoveEvent,
	right: MayOpenRooms,
	on: EventRecord.schema,
	title: 'Move',
	submit: 'Move event',
	given: { id: 'id' }
}) {}

class Events extends Records.Resource('Events', {
	from: EventRecord,
	right: MayOpenRooms,
	title: 'title',
	list: ['title', 'locationId', 'roomId'],
	filters: ['locationId'],
	editInList: ['locationId'],
	actions: [Move],
	calendar: { title: 'Plan', start: 'start', end: 'end', beside: 'locationId', name: ['title'] }
}) {}

const resources = Records.all(Events, Rooms, Locations, Sponsors);
class Venue extends Domain.Model('Venue', {
	...resources,
	aggregates: [...resources.aggregates, LocationName],
	decisions: [...resources.decisions, LocationAddition]
}) {}
class VenueApi extends Domain.Api('VenueApi', { model: Venue }) {}
class VenueAdmin extends Admin.Panel('VenueAdmin', {
	serves: VenueApi,
	resources: [Events, Rooms, Locations, Sponsors],
	leftOut: [LocationRecord.Create]
}) {}

const venue = connect(VenueApi);

const files = Layer.sync(FileStore, () => {
	const heads = new Map<string, FileHead>();
	return {
		upload: ({ key, type, size }) =>
			Effect.sync(() => {
				heads.set(key, { type, size });
				return { address: Redacted.make(`/put/${encodeURIComponent(key)}`), headers: {} };
			}),
		open: ({ key }) => Effect.succeed(Redacted.make(`/get/${encodeURIComponent(key)}`)),
		head: (key) => Effect.sync(() => heads.get(key) ?? null),
		remove: (key) => Effect.sync(() => void heads.delete(key)),
		removeFolder: () => Effect.void
	};
});

const server = resources.guards.pipe(
	Layer.provideMerge(Venue.layer(resources.layer)),
	Layer.provide(Domain.InMemory),
	Layer.provide(files),
	Layer.provide(PeopleLive),
	Layer.provideMerge(GuardsLive),
	Layer.provideMerge(Layer.mergeAll(Tables.layer, Sessions.layer)),
	Layer.provideMerge(RecordStore.layerMemory)
);

export const openVenue = Effect.gen(function* () {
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
	const inProcess = besideThePage(VenueApi, services);
	const client = withRows(
		yield* Effect.provide(
			VenueApi.clientInProcess,
			Layer.merge(
				Layer.succeedContext(services),
				carry(Effect.succeed(`${PEOPLE.office.id}:script`))
			)
		),
		VenueApi,
		services
	);
	const asCaller = Layer.unwrap(
		Effect.map(Caller, ({ token }) => inProcess.pipe(Layer.provide(carry(token))))
	);
	const gates = { creates: Latch.makeUnsafe(true), choices: Latch.makeUnsafe(true) };
	const sent: Array<{ readonly name: string; readonly input: unknown }> = [];
	const { Source } = queriesOf(Locations);
	const { Source: RoomSource } = queriesOf(Rooms);
	const { Source: SponsorSource } = queriesOf(Sponsors);
	const gated = Layer.mergeAll(
		Layer.effect(
			Source,
			Effect.map(Source, (source) => ({
				...source,
				run: ((...asked) => {
					sent.push({ name: asked[0].actionName, input: asked[1] });
					return Effect.andThen(Latch.await(gates.creates), source.run(...asked));
				}) as typeof source.run
			}))
		),
		Layer.effect(
			RoomSource,
			Effect.map(RoomSource, (source) => ({
				...source,
				choices: ((...asked) =>
					Effect.andThen(
						Latch.await(gates.choices),
						source.choices(...asked)
					)) as typeof source.choices
			}))
		),
		Layer.effect(
			SponsorSource,
			Effect.map(SponsorSource, (source) => ({
				...source,
				choices: ((...asked) =>
					Effect.andThen(
						Latch.await(gates.choices),
						source.choices(...asked)
					)) as typeof source.choices
			}))
		)
	);
	const sources = venue
		.sources(Events, Rooms, Locations, Sponsors)
		.pipe(Layer.provide(venue.layer), Layer.provide(asCaller));
	const views = pagesOf(VenueAdmin, {
		title: 'Venue',
		fieldTypes,
		sources: gated.pipe(Layer.provideMerge(sources)),
		person: personWith,
		holds,
		account: ({ name }) => ({ name, detail: 'Venue' })
	});
	const addLocation = (id: string, name: string, secret = false) =>
		Effect.andThen(client.AddLocation({ id, name, secret }), ({ commits }) =>
			client.LocationDetails({ id }, { atLeast: commits })
		);
	const addEvent = (id: string, title: string) => {
		const refers = { locationId: null, roomId: null, rainId: null, sponsorIds: [] };
		const rest = { start: 0, end: 3_600_000, talks: [], poster: null, note: '' };
		return Effect.andThen(client.CreateEvent({ id, title, ...refers, ...rest }), ({ commits }) =>
			client.EventDetails({ id }, { atLeast: commits })
		);
	};
	const idOf = (role: Role) => PEOPLE[role].id;
	return { client, views, rank, gates, sent, addLocation, addEvent, idOf };
});
