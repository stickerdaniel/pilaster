import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Latch from 'effect/Latch';
import * as Layer from 'effect/Layer';
import type { RecordSchema } from '#repo/core';
import { openTable } from '#repo/source-domain';
import { Booking } from './booking.ts';
import { Person, Team } from './directory.ts';
import { BookingIndex, DirectoryIndex } from './indexes.ts';
import { Room } from './room.ts';

const named = <S extends RecordSchema>(name: string, schema: S) =>
	openTable({ name, schema, search: ['name'], filters: [], sorts: [] });

export const DIRECTORY = {
	rooms: 'DirectoryRooms',
	persons: 'DirectoryPersons',
	teams: 'DirectoryTeams'
} as const;

const openTables = Effect.all({
	bookings: openTable({
		name: 'BookingIndex',
		schema: Booking,
		search: [],
		filters: ['status', 'personId'],
		sorts: ['start', 'end']
	}),
	rooms: named(DIRECTORY.rooms, Room),
	persons: named(DIRECTORY.persons, Person),
	teams: named(DIRECTORY.teams, Team)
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
