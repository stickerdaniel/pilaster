import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as References from 'effect/References';
import * as Schema from 'effect/Schema';
import * as Admin from '#repo/core';
import { fieldTypes } from '#repo/fields';
import { connect, RecordStore } from '#repo/source-domain';
import { Caller, pagesOf } from '#repo/ui';
import { carry, holds, MayListBookings } from '../acting.ts';
import { GuardsLive, PeopleLive, Sessions } from '../acting-live.ts';
import { personWith } from '../ChoosePerson.ts';
import { Records } from '../records.ts';
import { Tables } from '../tables.ts';
import { besideThePage } from './beside-the-page.ts';

const right = MayListBookings;

const Room = Schema.Struct({ id: Schema.String, name: Schema.String });
class RoomRecord extends Records.Aggregate('Room', {
	schema: Room,
	right
}) {}

const Booking = Schema.Struct({
	id: Schema.String,
	guest: Schema.String,
	roomId: Schema.String.pipe(Admin.refersTo(() => RoomRecord.schema))
});
class BookingRecord extends Records.Aggregate('Booking', {
	schema: Booking,
	right
}) {}

class Booked extends Records.Filter('Booked', {
	from: RoomRecord,
	title: 'Bookings',
	has: { booking: { of: () => BookingRecord, through: 'roomId' } },
	choices: {
		some: { title: 'With a booking', where: () => ({ booking: true }) },
		none: { title: 'Without a booking', where: () => ({ booking: false }) }
	}
}) {}

class Bookings extends Records.Resource('Bookings', {
	from: BookingRecord,
	right,
	title: 'guest',
	list: ['guest', 'roomId']
}) {}

class Rooms extends Records.Resource('Rooms', {
	from: RoomRecord,
	right,
	title: 'name',
	list: ['name'],
	filters: [Booked],
	sorts: ['name'],
	lists: [{ of: () => Bookings, through: 'roomId' }]
}) {}

const resources = Records.all(Rooms, Bookings);
class Hostel extends Domain.Model('Hostel', resources) {}
class HostelApi extends Domain.Api('HostelApi', { model: Hostel }) {}
class HostelAdmin extends Admin.Panel('HostelAdmin', {
	serves: HostelApi,
	resources: [Rooms, Bookings]
}) {}

const hostel = connect(HostelApi);

const server = resources.guards.pipe(
	Layer.provideMerge(Hostel.layer(resources.layer)),
	Layer.provide(Domain.InMemory),
	Layer.provideMerge(Layer.merge(GuardsLive, PeopleLive)),
	Layer.provideMerge(Layer.mergeAll(Tables.layer, Sessions.layer)),
	Layer.provideMerge(RecordStore.layerMemory)
);

export const openHostel = Effect.gen(function* () {
	const services = yield* Layer.build(server).pipe(
		Effect.provideService(References.MinimumLogLevel, 'Warn')
	);
	const { persons } = yield* Effect.provide(Tables, services);
	const row = { id: '1', name: 'Arlo Ashdown', role: 'office', teamIds: [] } as const;
	yield* persons.write([{ id: row.id, row, stream: 'script', seq: 1 }]);
	const client = yield* Effect.provide(
		HostelApi.clientInProcess,
		Layer.merge(Layer.succeedContext(services), carry(Effect.succeed('1:script')))
	);
	for (const name of ['Attic', 'Cellar'])
		yield* client.CreateRoom({ id: name.toLowerCase(), name });
	yield* client.CreateBooking({ id: 'first', guest: 'Cleo Crane', roomId: 'attic' });
	const inProcess = besideThePage(HostelApi, services);
	const asCaller = Layer.unwrap(
		Effect.map(Caller, ({ token }) => inProcess.pipe(Layer.provide(carry(token))))
	);
	const views = pagesOf(HostelAdmin, {
		title: 'Hostel',
		fieldTypes,
		sources: hostel
			.sources(Rooms, Bookings)
			.pipe(Layer.provide(hostel.layer), Layer.provide(asCaller)),
		person: personWith,
		holds,
		account: ({ name }) => ({ name, detail: 'Hostel' })
	});
	return { views };
});
