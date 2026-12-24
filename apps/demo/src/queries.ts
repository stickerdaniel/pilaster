import * as Domain from '@alchemy.run/domain';
import * as Schema from 'effect/Schema';
import { Available } from '#repo/core';
import { ActingPerson } from './acting.ts';
import { Booking, BookingDetail, BookingStatus } from './booking.ts';
import { Room, Team } from './directory.ts';
import { BookingIndex, DirectoryIndex } from './tables.ts';

export const BookingRow = Schema.Struct({
	...Booking.fields,
	room: Schema.String,
	person: Schema.String,
	team: Schema.String,
	available: Available(['Edit', 'Confirm', 'Decline', 'Cancel', 'Remove'])
});
export type BookingRow = typeof BookingRow.Type;

const filter = { search: Schema.String, status: Schema.NullOr(BookingStatus) };
const sort = { sortBy: Schema.Literals(['start', 'end']), descending: Schema.Boolean };

export const PageSize = Schema.Literals([25, 50, 100]);

const Cursor = Schema.NullOr(Schema.String);

export class CursorRefused extends Domain.Rejection('CursorRefused') {}

export class BookingList extends Domain.Query('BookingList', {
	middleware: [ActingPerson],
	input: { ...filter, ...sort },
	success: BookingRow,
	paged: true,
	rejects: [CursorRefused],
	waitsFor: [BookingIndex]
}) {}

const page = {
	middleware: [ActingPerson],
	input: { ...filter, ...sort, after: Cursor, take: PageSize },
	success: Schema.Struct({
		entries: Schema.Array(BookingRow),
		previous: Cursor,
		next: Cursor
	}),
	rejects: [CursorRefused]
} as const;

export class BookingPage extends Domain.Query('BookingPage', {
	...page,
	waitsFor: [BookingIndex]
}) {}

export class BookingPageWithoutWait extends Domain.Query('BookingPageWithoutWait', page) {}

export class BookingCount extends Domain.Query('BookingCount', {
	middleware: [ActingPerson],
	input: filter,
	success: Schema.Int,
	waitsFor: [BookingIndex]
}) {}

export class BookingLastPage extends Domain.Query('BookingLastPage', {
	middleware: [ActingPerson],
	input: { ...filter, ...sort, take: PageSize },
	success: Cursor,
	waitsFor: [BookingIndex]
}) {}

export class BookingActions extends Domain.Query('BookingActions', {
	middleware: [ActingPerson],
	success: Available(['Create'])
}) {}

export const Directory = Schema.Struct({
	rooms: Schema.Array(Room),
	persons: Schema.Array(
		Schema.Struct({ id: Schema.String, name: Schema.String, teams: Schema.Array(Team) })
	)
});
export type Directory = typeof Directory.Type;

export class BookingOptions extends Domain.Query('BookingOptions', {
	middleware: [ActingPerson],
	success: Directory,
	waitsFor: [DirectoryIndex]
}) {}

export const HISTORY = {
	BookingSubmitted: 'requested',
	BookingChanged: 'changed',
	BookingConfirmed: 'confirmed',
	BookingDeclined: 'declined',
	BookingCanceled: 'canceled',
	BookingRemoved: 'removed'
} as const;

export const CHANGEABLE = ['person', 'team', 'start', 'end', 'code', 'reason'] as const;
const Value = Schema.Union([Schema.String, Schema.Int]);
const ValueChange = Schema.Struct({
	field: Schema.Literals(CHANGEABLE),
	before: Value,
	after: Value
});

const HistoryEntry = Schema.Struct({
	event: Schema.Literals(Object.values(HISTORY)),
	person: Schema.String,
	message: Schema.NullOr(Schema.String),
	changes: Schema.Array(ValueChange),
	at: Schema.Number
});

const BookingDetails = Schema.Struct({
	...BookingRow.fields,
	removed: Schema.Boolean,
	history: Schema.Array(HistoryEntry)
});
export type BookingDetails = typeof BookingDetails.Type;

export class BookingRecord extends Domain.Query('BookingRecord', {
	middleware: [ActingPerson],
	input: { bookingId: Schema.String },
	success: Schema.NullOr(BookingDetails),
	waitsFor: [BookingDetail]
}) {}
