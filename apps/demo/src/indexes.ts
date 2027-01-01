import * as Domain from '@alchemy.run/domain';
import * as Schema from 'effect/Schema';
import { bookingEvents, RoomCalendar } from './booking.ts';
import { PersonAdded, PersonRecord, TeamAdded, TeamRecord } from './directory.ts';
import { RoomAdded, RoomChanged, RoomClosed, RoomRecord } from './room.ts';

export class BookingIndex extends Domain.Projection('BookingIndex', {
	from: [RoomCalendar],
	key: Schema.String,
	keyOf: { RoomCalendar: ({ event }) => event.booking.id },
	on: bookingEvents
}) {}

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
