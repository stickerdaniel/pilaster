import * as Domain from '@alchemy.run/domain';
import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Latch from 'effect/Latch';
import * as Layer from 'effect/Layer';
import * as Schema from 'effect/Schema';
import { bookingEvents, RoomCalendar, type Booking } from './booking.ts';
import {
	PersonAdded,
	PersonRecord,
	RoomAdded,
	RoomChanged,
	RoomClosed,
	TeamAdded,
	TeamRecord,
	type Person,
	type Room,
	type Team
} from './directory.ts';
import { RoomRecord } from './room.ts';

export class Tables extends Context.Service<
	Tables,
	{
		readonly bookings: Map<string, Booking>;
		readonly rooms: Map<string, Room>;
		readonly persons: Map<string, Person>;
		readonly teams: Map<string, Team>;
	}
>()('demo/Tables') {
	static readonly layer = Layer.sync(Tables, () => ({
		bookings: new Map(),
		rooms: new Map(),
		persons: new Map(),
		teams: new Map()
	}));
}

export class BookingIndexGate extends Context.Service<BookingIndexGate, Latch.Latch>()(
	'demo/BookingIndexGate'
) {
	static readonly layer = Layer.effect(BookingIndexGate, Latch.make(true));
}

export class BookingIndex extends Domain.Projection('BookingIndex', {
	from: [RoomCalendar],
	key: Schema.String,
	keyOf: { RoomCalendar: ({ event }) => event.booking.id },
	on: bookingEvents
}) {}

export const BookingIndexLive = BookingIndex.toLayer(
	Effect.gen(function* () {
		const { bookings } = yield* Tables;
		const gate = yield* BookingIndexGate;
		return Effect.fn(function* (batch) {
			yield* Latch.await(gate);
			for (const { event } of batch) {
				if (event._tag === 'BookingRemoved') bookings.delete(event.booking.id);
				else bookings.set(event.booking.id, event.booking);
			}
		});
	})
);

export class DirectoryIndex extends Domain.Projection('DirectoryIndex', {
	from: [RoomRecord, TeamRecord, PersonRecord],
	key: Schema.String,
	keyOf: {
		Room: ({ source }) => `room/${source.id}`,
		Team: ({ source }) => `team/${source.id}`,
		Person: ({ source }) => `person/${source.id}`
	},
	on: [RoomAdded, RoomChanged, RoomClosed, TeamAdded, PersonAdded]
}) {}

export const DirectoryIndexLive = DirectoryIndex.toLayer(
	Effect.map(
		Tables,
		({ rooms, teams, persons }) =>
			(batch) =>
				Effect.sync(() => {
					for (const { event } of batch) {
						if (event._tag === 'TeamAdded') teams.set(event.team.id, event.team);
						else if (event._tag === 'PersonAdded') persons.set(event.person.id, event.person);
						else rooms.set(event.room.id, event.room);
					}
				})
	)
);
