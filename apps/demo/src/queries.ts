import * as Domain from '@alchemy.run/domain';
import * as DateTime from 'effect/DateTime';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Schema from 'effect/Schema';
import * as Struct from 'effect/Struct';
import { ActingPerson } from './acting.ts';
import { Booking, BookingDetail, BookingStatus } from './booking.ts';
import { Room, Team } from './directory.ts';
import { BookingIndex, DirectoryIndex, Tables } from './tables.ts';

export const BookingRow = Schema.Struct({
	...Struct.omit(Booking.fields, ['reason']),
	room: Schema.String,
	person: Schema.String,
	team: Schema.String
});
export type BookingRow = typeof BookingRow.Type;

const filter = { search: Schema.String, status: Schema.NullOr(BookingStatus) };
const sort = { sortBy: Schema.Literals(['start', 'end']), descending: Schema.Boolean };

export const PageSize = Schema.Literals([25, 50, 100]);

const Cursor = Schema.NullOr(Schema.String);

class CursorRefused extends Domain.Rejection('CursorRefused') {}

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

export class BookingOptions extends Domain.Query('BookingOptions', {
	middleware: [ActingPerson],
	success: Schema.Struct({
		rooms: Schema.Array(Room),
		persons: Schema.Array(
			Schema.Struct({ id: Schema.String, name: Schema.String, teams: Schema.Array(Team) })
		)
	}),
	waitsFor: [DirectoryIndex]
}) {}

const HISTORY = {
	BookingSubmitted: 'requested',
	BookingChanged: 'changed',
	BookingConfirmed: 'confirmed',
	BookingDeclined: 'declined',
	BookingCanceled: 'canceled',
	BookingRemoved: 'removed'
} as const;

const CHANGEABLE = ['person', 'team', 'start', 'end', 'code', 'reason'] as const;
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
export type HistoryEntry = typeof HistoryEntry.Type;

export const BookingDetails = Schema.Struct({
	...BookingRow.fields,
	reason: Schema.String,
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

type Filter = (typeof BookingCount)['~input'];
type Listing = (typeof BookingList)['~input'];
type Position = { readonly value: number; readonly id: string };

const positionOf = (row: BookingRow, { sortBy }: Listing): Position => ({
	value: row[sortBy],
	id: row.id
});

const cursorOf = ({ value, id }: Position) => `${value}:${id}`;

const parseCursor = (cursor: string): Position | undefined => {
	const [, value, id] = /^(-?\d+):(.+)$/.exec(cursor) ?? [];
	return value && id ? { value: Number(value), id } : undefined;
};

const compare =
	({ descending }: Listing) =>
	(a: Position, b: Position) =>
		(a.value - b.value || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)) * (descending ? -1 : 1);

const nameIn = (table: ReadonlyMap<string, { readonly name: string }>, id: string) =>
	table.get(id)?.name ?? '';

const named = ({ rooms, persons, teams }: Tables['Service'], booking: Booking) => ({
	...booking,
	room: nameIn(rooms, booking.roomId),
	person: nameIn(persons, booking.personId),
	team: nameIn(teams, booking.teamId)
});

const changesBetween = (tables: Tables['Service'], earlier: Booking, later: Booking) => {
	const [before, after] = [named(tables, earlier), named(tables, later)];
	return CHANGEABLE.flatMap((field) =>
		before[field] === after[field] ? [] : [{ field, before: before[field], after: after[field] }]
	);
};

const matching = (tables: Tables['Service'], { search, status }: Filter): BookingRow[] => {
	const term = search.trim().toLowerCase();
	return [...tables.bookings.values()]
		.filter((booking) => status === null || booking.status === status)
		.map((booking) => Struct.omit(named(tables, booking), ['reason']))
		.filter(({ room, person, team }) =>
			[room, person, team].some((name) => name.toLowerCase().includes(term))
		);
};

const ordered = (tables: Tables['Service'], listing: Listing) => {
	const order = compare(listing);
	return matching(tables, listing).sort((a, b) =>
		order(positionOf(a, listing), positionOf(b, listing))
	);
};

const cursorAt = (rows: readonly BookingRow[], index: number, listing: Listing) => {
	const row = rows[index];
	return row ? cursorOf(positionOf(row, listing)) : null;
};

const readPage = Effect.fn(function* (
	tables: Tables['Service'],
	listing: Listing,
	after: string | null,
	take: number
) {
	const position = after === null ? undefined : parseCursor(after);
	if (after !== null && !position) return yield* new CursorRefused();
	const rows = ordered(tables, listing);
	const start = position
		? rows.filter((row) => compare(listing)(positionOf(row, listing), position) <= 0).length
		: 0;
	const end = start + take;
	return {
		entries: rows.slice(start, end),
		previous: cursorAt(rows, start - take - 1, listing),
		next: end < rows.length ? cursorAt(rows, end - 1, listing) : null
	};
});

const readList = Effect.map(
	Tables,
	(tables) =>
		(listing: Listing, { after, take }: Domain.Query.PageRequest) =>
			Effect.map(readPage(tables, listing, after ?? null, take), ({ entries, next }) => ({
				entries,
				cursor: next
			}))
);

const readBookingPage = Effect.map(
	Tables,
	(tables) =>
		({ after, take, ...listing }: (typeof BookingPage)['~input']) =>
			readPage(tables, listing, after, take)
);

const pageSizes = { take: { default: 25, max: 100 } };

const byName = (a: { readonly name: string }, b: { readonly name: string }) =>
	a.name < b.name ? -1 : 1;

export const QueriesLive = Layer.mergeAll(
	BookingList.toLayer(readList, pageSizes),
	BookingPage.toLayer(readBookingPage),
	BookingPageWithoutWait.toLayer(readBookingPage),
	BookingCount.toLayer(
		Effect.map(Tables, (tables) => (filter) => Effect.sync(() => matching(tables, filter).length))
	),
	BookingLastPage.toLayer(
		Effect.map(
			Tables,
			(tables) =>
				({ take, ...listing }) =>
					Effect.sync(() => {
						const rows = ordered(tables, listing);
						return cursorAt(rows, Math.floor((rows.length - 1) / take) * take - 1, listing);
					})
		)
	),
	BookingRecord.toLayer(
		Effect.gen(function* () {
			const tables = yield* Tables;
			const details = yield* BookingDetail;
			return Effect.fn(function* ({ bookingId }) {
				const { entries } = yield* details.list(bookingId, { order: 'desc' });
				const [latest] = entries;
				return latest
					? {
							...named(tables, latest.event.booking),
							removed: latest.event._tag === 'BookingRemoved',
							history: entries.map(({ event, envelope }, index) => ({
								event: HISTORY[event._tag],
								person: nameIn(tables.persons, event.by),
								message: event._tag === 'BookingDeclined' ? event.message : null,
								changes: changesBetween(
									tables,
									entries[index + 1]?.event.booking ?? event.booking,
									event.booking
								),
								at: DateTime.toEpochMillis(envelope.at)
							}))
						}
					: null;
			});
		})
	),
	BookingOptions.toLayer(
		Effect.map(
			Tables,
			({ rooms, persons, teams }) =>
				() =>
					Effect.sync(() => ({
						rooms: [...rooms.values()].sort(byName),
						persons: [...persons.values()].sort(byName).map(({ id, name, teamIds }) => ({
							id,
							name,
							teams: teamIds.flatMap((teamId) => teams.get(teamId) ?? [])
						}))
					}))
		)
	)
);
