import * as Domain from '@alchemy.run/domain';
import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Latch from 'effect/Latch';
import * as Layer from 'effect/Layer';
import * as Schema from 'effect/Schema';
import type { RecordSchema } from '#repo/core';
import { openTable } from '#repo/source-domain';
import { Booking, bookingEvents, RoomCalendar } from './booking.ts';
import {
	Person,
	PersonAdded,
	PersonRecord,
	Room,
	RoomAdded,
	RoomChanged,
	RoomClosed,
	Team,
	TeamAdded,
	TeamRecord
} from './directory.ts';
import { RoomRecord } from './room.ts';

const named = <S extends RecordSchema>(name: string, schema: S) =>
	openTable({ name, schema, search: ['name'], filters: [], sorts: [] });

const openTables = Effect.all({
	bookings: openTable({
		name: 'BookingIndex',
		schema: Booking,
		search: [],
		filters: ['status', 'personId'],
		sorts: ['start', 'end']
	}),
	rooms: named('DirectoryRooms', Room),
	persons: named('DirectoryPersons', Person),
	teams: named('DirectoryTeams', Team)
});

export class Tables extends Context.Service<Tables, Effect.Success<typeof openTables>>()(
	'demo/Tables'
) {
	static readonly layer = Layer.effect(Tables, openTables);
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
			yield* bookings.write(
				batch.map(({ event: { _tag, booking } }) => ({
					id: booking.id,
					row: _tag === 'BookingRemoved' ? null : booking,
					stream: `Booking/${booking.id}`,
					seq: booking.revision
				}))
			);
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
				Effect.forEach(
					batch,
					({ event, envelope: { stream, seq } }) => {
						const write = <Row extends { readonly id: string }>(row: Row) => [
							{ id: row.id, row, stream, seq }
						];
						if (event._tag === 'TeamAdded') return teams.write(write(event.team));
						if (event._tag === 'PersonAdded') return persons.write(write(event.person));
						return rooms.write(write(event.room));
					},
					{ discard: true }
				)
	)
);
