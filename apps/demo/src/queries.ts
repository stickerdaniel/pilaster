import * as Domain from '@alchemy.run/domain';
import * as Schema from 'effect/Schema';
import * as Struct from 'effect/Struct';
import {
	After,
	Available,
	filterOf,
	ForEach,
	HistoryEntry,
	PageSize,
	TallyWithEach,
	Trend
} from '#repo/core';
import { CursorRefused } from '#repo/source-domain';
import { ActingPerson, MayListBookings } from './acting.ts';
import { Booking, BookingDetail, NotStarted } from './booking.ts';
import { Team } from './directory.ts';
import { BookingIndex, DirectoryIndex } from './indexes.ts';

export const BookingRow = Schema.Struct({
	...Booking.fields,
	room: Schema.String,
	person: Schema.String,
	team: Schema.String,
	available: Available(['Edit', 'Confirm', 'Decline', 'Repeat', 'Resend', 'Cancel', 'Remove'], {
		Finish: NotStarted
	})
});
export type BookingRow = typeof BookingRow.Type;

const filter = {
	search: Schema.String,
	status: filterOf(Booking.fields.status),
	start: filterOf(Booking.fields.start),
	time: filterOf(Booking.fields.end),
	roomId: filterOf(Booking.fields.roomId),
	personId: filterOf(Booking.fields.personId),
	teamId: filterOf(Booking.fields.teamId),
	reason: filterOf(Booking.fields.reason)
};
const sort = { sortBy: Schema.Literals(['start', 'end']), descending: Schema.Boolean };

const Cursor = Schema.NullOr(Schema.String);

export class BookingList extends Domain.Query('BookingList', {
	middleware: [ActingPerson, MayListBookings],
	input: { ...filter, ...sort },
	success: BookingRow,
	paged: true,
	rejects: [CursorRefused],
	waitsFor: [BookingIndex]
}) {}

const page = {
	middleware: [ActingPerson, MayListBookings],
	input: { ...filter, ...sort, after: After, take: PageSize },
	success: Schema.Struct({
		entries: Schema.Array(BookingRow),
		previous: Cursor,
		before: Cursor,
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
	middleware: [ActingPerson, MayListBookings],
	input: filter,
	success: Schema.Int,
	waitsFor: [BookingIndex]
}) {}

export class BookingTally extends Domain.Query('BookingTally', {
	middleware: [ActingPerson, MayListBookings],
	input: {
		...filter,
		by: Schema.NullOr(Schema.Literals(['status', 'reason', 'roomId', 'personId', 'teamId'])),
		trend: Schema.optionalKey(Trend),
		each: Schema.optionalKey(ForEach)
	},
	success: TallyWithEach,
	waitsFor: [BookingIndex, DirectoryIndex]
}) {}

export class BookingLastPage extends Domain.Query('BookingLastPage', {
	middleware: [ActingPerson, MayListBookings],
	input: { ...filter, ...sort, take: PageSize },
	success: Cursor,
	waitsFor: [BookingIndex]
}) {}

export class BookingActions extends Domain.Query('BookingActions', {
	middleware: [ActingPerson, MayListBookings],
	success: Available(['Create'])
}) {}

export const Directory = Schema.Struct({
	rooms: Schema.Array(
		Schema.Struct({ id: Schema.String, name: Schema.String, capacity: Schema.Int })
	),
	persons: Schema.Array(
		Schema.Struct({ id: Schema.String, name: Schema.String, teams: Schema.Array(Team) })
	)
});
export type Directory = typeof Directory.Type;

export class BookingOptions extends Domain.Query('BookingOptions', {
	middleware: [ActingPerson, MayListBookings],
	success: Directory,
	waitsFor: [DirectoryIndex]
}) {}

export const HISTORY = {
	BookingSubmitted: 'requested',
	BookingChanged: 'changed',
	BookingArrived: 'changed',
	BookingConfirmed: 'confirmed',
	BookingDeclined: 'declined',
	BookingFinished: 'finished',
	CodeSent: 'code sent',
	BookingCanceled: 'canceled',
	BookingRemoved: 'removed'
} as const;

const BookingDetails = Schema.Struct({
	...BookingRow.fields,
	removed: Schema.Boolean,
	history: Schema.Array(
		Schema.Struct({
			...Struct.omit(HistoryEntry.fields, ['title']),
			event: Schema.Literals([...new Set(Object.values(HISTORY))])
		})
	)
});
export type BookingDetails = typeof BookingDetails.Type;

export class BookingRecord extends Domain.Query('BookingRecord', {
	middleware: [ActingPerson],
	input: { bookingId: Schema.String },
	success: Schema.NullOr(BookingDetails),
	waitsFor: [BookingDetail]
}) {}
