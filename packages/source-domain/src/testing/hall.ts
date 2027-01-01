import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as References from 'effect/References';
import * as Schema from 'effect/Schema';
import * as Admin from '#repo/core/internal';
import {
	connect,
	FieldClosed,
	RecordArchived,
	RecordMissing,
	RecordStore,
	RecordUnfit,
	ReferenceRefused,
	snapshotOf
} from '../index.ts';
import {
	carry,
	guardsLive,
	MayBorrow,
	MaySeeShelves,
	Records,
	SignedIn,
	type PersonId
} from './workshop.ts';

const Building = Schema.Struct({ id: Schema.String, name: Schema.String });
class BuildingRecord extends Records.Aggregate('Building', {
	schema: Building,
	right: MayBorrow
}) {}
class Buildings extends Records.Resource('Buildings', {
	from: BuildingRecord,
	right: MayBorrow,
	title: 'name'
}) {}

const no = Effect.succeed(false);
const Room = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	buildingId: Schema.String.pipe(Admin.refersTo(() => BuildingRecord.schema)),
	state: Admin.Choice({ open: 'Open', closed: 'Closed' }),
	secret: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(no)),
	alarmed: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(no)),
	seats: Schema.Int.pipe(Schema.withDecodingDefaultKey(Effect.succeed(50)))
});
class RoomRecord extends Records.Aggregate('Room', {
	schema: Room,
	right: MayBorrow,
	sees: ({ role }) => (role === 'staff' ? {} : { secret: false }),
	access: { alarmed: { hidden: ({ person }) => person.role !== 'staff' } }
}) {}
class Rooms extends Records.Resource('Rooms', {
	from: RoomRecord,
	right: MayBorrow,
	title: 'name',
	search: ['name']
}) {}

const roomRef = Schema.String.pipe(Admin.refersTo(() => RoomRecord.schema));
const Meal = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	buildingId: Schema.String.pipe(Admin.refersTo(() => BuildingRecord.schema)),
	roomId: Schema.NullOr(roomRef)
});
const Booking = Schema.Struct({
	id: Schema.String,
	title: Schema.String,
	buildingId: Schema.String.pipe(Admin.refersTo(() => BuildingRecord.schema)),
	roomId: Schema.NullOr(roomRef),
	spareId: Schema.NullOr(roomRef),
	quietId: Schema.NullOr(roomRef),
	otherIds: Schema.Array(roomRef).pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
	meals: Admin.Parts(Meal, { title: 'name', most: 5 }),
	afterId: Schema.NullOr(Schema.String).annotate({
		admin: { relation: (): Admin.RecordSchema => BookingRecord.schema }
	})
});

class BookingMoved extends Domain.Event('BookingMoved', snapshotOf(Booking)) {}
class MoveBooking extends Domain.Command('MoveBooking', {
	middleware: [SignedIn, MayBorrow],
	input: { id: Schema.String, buildingId: Booking.fields.buildingId },
	events: [BookingMoved],
	rejects: [RecordMissing, RecordArchived, FieldClosed, ReferenceRefused, RecordUnfit]
}) {}
class BookingSeated extends Domain.Event('BookingSeated', snapshotOf(Booking)) {}
class SeatBooking extends Domain.Command('SeatBooking', {
	middleware: [SignedIn, MayBorrow],
	input: { id: Schema.String, roomId: roomRef },
	events: [BookingSeated],
	rejects: [RecordMissing, RecordArchived, FieldClosed, ReferenceRefused, RecordUnfit]
}) {}

class BookingRecord extends Records.Aggregate('Booking', {
	schema: Booking,
	right: MayBorrow,
	offers: {
		roomId: {
			follows: ['buildingId'],
			where: ({ record }) => ({ state: 'open', buildingId: record.buildingId })
		},
		spareId: { where: () => ({ state: 'open' }) },
		quietId: { where: () => ({ alarmed: false }) },
		otherIds: { where: () => ({ state: 'open' }) },
		'meals.roomId': {
			follows: ['buildingId'],
			where: ({ record }) => ({ buildingId: record.buildingId })
		}
	},
	commands: [MoveBooking, SeatBooking],
	decide: {
		MoveBooking: (_, { buildingId }) => ({ buildingId }),
		SeatBooking: (_, { roomId }) => ({ roomId })
	}
}) {}

class Move extends Admin.Action('Move', {
	command: MoveBooking,
	right: MayBorrow,
	on: BookingRecord.schema,
	title: 'Move',
	given: { id: 'id' },
	many: true
}) {}
class Seat extends Admin.Action('Seat', {
	command: SeatBooking,
	right: MayBorrow,
	on: BookingRecord.schema,
	title: 'Seat',
	given: { id: 'id' },
	many: true
}) {}
class Bookings extends Records.Resource('Bookings', {
	from: BookingRecord,
	right: { list: MayBorrow, record: MaySeeShelves },
	title: 'title',
	filters: ['roomId'],
	actions: [Move, Seat],
	imports: { right: MayBorrow, by: 'title' }
}) {}

const Keyholder = Schema.Struct({
	bookingId: Schema.String.pipe(Admin.refersTo(() => BookingRecord.schema)),
	roomId: Schema.String.pipe(Admin.refersTo(() => RoomRecord.schema)),
	buildingId: Schema.String.pipe(Admin.refersTo(() => BuildingRecord.schema)),
	doorId: Schema.NullOr(roomRef)
});
class KeyholderRecord extends Records.Link('Keyholder', {
	schema: Keyholder,
	between: ['bookingId', 'roomId'],
	right: MayBorrow,
	offers: {
		roomId: { where: () => ({ state: 'open' }) },
		doorId: {
			follows: ['buildingId'],
			where: ({ record }) => ({ buildingId: record.buildingId })
		}
	}
}) {}
class Keyholders extends Records.Resource('Keyholders', {
	from: KeyholderRecord,
	right: MayBorrow
}) {}

const seated = {
	follows: ['people'],
	where: ({ record }: { readonly record: { readonly people: number } }) => ({
		seats: { gte: record.people }
	})
} as const;
const Talk = Schema.Struct({
	id: Schema.String,
	title: Schema.String,
	people: Schema.Int,
	roomId: Schema.NullOr(roomRef),
	backId: Schema.NullOr(roomRef)
});
class TalkRecord extends Records.Aggregate('Talk', {
	schema: Talk,
	right: MayBorrow,
	access: {
		roomId: { readOnly: ({ person }) => person.role === 'guest' },
		backId: { hidden: ({ person }) => person.role === 'guest' }
	},
	offers: { roomId: seated, backId: seated }
}) {}
class Talks extends Records.Resource('Talks', {
	from: TalkRecord,
	right: MayBorrow,
	title: 'title',
	imports: { right: MayBorrow, by: 'title' }
}) {}

const resources = Records.all(Buildings, Rooms, Bookings, Keyholders, Talks);
class Hall extends Domain.Model('Hall', resources) {}
export class HallApi extends Domain.Api('HallApi', { model: Hall }) {}
const hall = connect(HallApi);

export const openRooms = Effect.fn(function* (
	store: Layer.Layer<RecordStore> = RecordStore.layerMemory
) {
	const context = yield* Layer.build(
		resources.guards.pipe(
			Layer.provideMerge(Hall.layer(resources.layer)),
			Layer.provide(Domain.InMemory),
			Layer.provideMerge(Layer.merge(store, guardsLive))
		)
	).pipe(Effect.provideService(References.MinimumLogLevel, 'Warn'));
	const as = (person: PersonId) =>
		Effect.gen(function* () {
			const client = yield* Effect.provide(HallApi.clientInProcess, carry(person));
			const sources = yield* Layer.build(
				hall.layer.pipe(Layer.provide(HallApi.layerClientInProcess), Layer.provide(carry(person)))
			);
			const bookings = yield* Effect.provide(hall.source(Bookings), sources);
			return { client, bookings };
		}).pipe(Effect.provideContext(context));
	const [ada, gil] = yield* Effect.all([as('ada'), as('gil')]);
	const { client } = ada;
	yield* client.CreateBuilding({ id: 'north', name: 'North' });
	yield* client.CreateBuilding({ id: 'south', name: 'South' });
	const made = yield* Effect.forEach(ROOMS, ([id, buildingId, state, secret = false]) =>
		client.CreateRoom({
			id,
			name: id.toUpperCase(),
			buildingId,
			state,
			secret,
			alarmed: id === 'n2'
		})
	);
	const atLeast = made.flatMap(({ commits }) => commits);
	yield* client.BookingChoices({ field: 'roomId', search: '' }, { atLeast });
	const pia = yield* as('pia');
	return { ada, gil, pia, context };
});
const ROOMS = [
	['n1', 'north', 'open'],
	['n2', 'north', 'open'],
	['n3', 'north', 'closed'],
	['n4', 'north', 'open', true],
	['s1', 'south', 'open'],
	['s2', 'south', 'closed']
] as const satisfies ReadonlyArray<readonly [string, string, 'open' | 'closed', boolean?]>;
export type OpenHall = Effect.Success<ReturnType<typeof openRooms>>;
