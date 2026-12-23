import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Schema from 'effect/Schema';
import * as Struct from 'effect/Struct';
import { Booking, BookingStatus } from './booking.ts';
import { Room, Team } from './directory.ts';
import { BookingIndex, DirectoryIndex, Tables } from './tables.ts';

const BookingRow = Schema.Struct({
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

const list = {
	input: { ...filter, ...sort },
	success: BookingRow,
	paged: true,
	rejects: [CursorRefused]
} as const;

export class BookingList extends Domain.Query('BookingList', {
	...list,
	waitsFor: [BookingIndex]
}) {}

export class BookingListWithoutWait extends Domain.Query('BookingListWithoutWait', list) {}

export class BookingPage extends Domain.Query('BookingPage', {
	input: { ...filter, ...sort, after: Cursor, take: PageSize },
	success: Schema.Struct({
		entries: Schema.Array(BookingRow),
		previous: Cursor,
		next: Cursor
	}),
	rejects: [CursorRefused],
	waitsFor: [BookingIndex]
}) {}

export class BookingCount extends Domain.Query('BookingCount', {
	input: filter,
	success: Schema.Int,
	waitsFor: [BookingIndex]
}) {}

export class BookingLastPage extends Domain.Query('BookingLastPage', {
	input: { ...filter, ...sort, take: PageSize },
	success: Cursor,
	waitsFor: [BookingIndex]
}) {}

export class BookingOptions extends Domain.Query('BookingOptions', {
	success: Schema.Struct({
		rooms: Schema.Array(Room),
		persons: Schema.Array(
			Schema.Struct({ id: Schema.String, name: Schema.String, teams: Schema.Array(Team) })
		)
	}),
	waitsFor: [DirectoryIndex]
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

const matching = (tables: Tables['Service'], { search, status }: Filter): BookingRow[] => {
	const term = search.trim().toLowerCase();
	return [...tables.bookings.values()]
		.filter((booking) => status === null || booking.status === status)
		.map((booking) => ({
			...Struct.omit(booking, ['reason']),
			room: nameIn(tables.rooms, booking.roomId),
			person: nameIn(tables.persons, booking.personId),
			team: nameIn(tables.teams, booking.teamId)
		}))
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

const pageSizes = { take: { default: 25, max: 100 } };

const byName = (a: { readonly name: string }, b: { readonly name: string }) =>
	a.name < b.name ? -1 : 1;

export const QueriesLive = Layer.mergeAll(
	BookingList.toLayer(readList, pageSizes),
	BookingListWithoutWait.toLayer(readList, pageSizes),
	BookingPage.toLayer(
		Effect.map(
			Tables,
			(tables) =>
				({ after, take, ...listing }) =>
					readPage(tables, listing, after, take)
		)
	),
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
