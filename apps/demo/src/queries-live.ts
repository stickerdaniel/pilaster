import type * as Domain from '@alchemy.run/domain';
import * as DateTime from 'effect/DateTime';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import { availableAlone, availableOn } from '#repo/core';
import { CurrentPerson, holds, sees } from './acting.ts';
import { BookingDetail, type Booking } from './booking.ts';
import { Bookings } from './bookings/Bookings.ts';
import {
	BookingActions,
	BookingCount,
	BookingLastPage,
	BookingList,
	BookingOptions,
	BookingPage,
	BookingPageWithoutWait,
	BookingRecord,
	CHANGEABLE,
	CursorRefused,
	HISTORY
} from './queries.ts';
import { Tables } from './tables.ts';

type Filter = (typeof BookingCount)['~input'];
type Listing = (typeof BookingList)['~input'];
type Position = { readonly value: number; readonly id: string };

const positionOf = (row: Booking, { sortBy }: Listing): Position => ({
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

type Asker = CurrentPerson['Service'];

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

const matching = (tables: Tables['Service'], asker: Asker, { search, status }: Filter) => {
	const term = search.trim().toLowerCase();
	return [...tables.bookings.values()]
		.filter((booking) => sees(asker, booking) && (status === null || booking.status === status))
		.map((booking) => named(tables, booking))
		.filter(({ room, person, team }) =>
			[room, person, team].some((name) => name.toLowerCase().includes(term))
		);
};

const ordered = (tables: Tables['Service'], asker: Asker, listing: Listing) => {
	const order = compare(listing);
	return matching(tables, asker, listing).sort((a, b) =>
		order(positionOf(a, listing), positionOf(b, listing))
	);
};

const cursorAt = (rows: readonly Booking[], index: number, listing: Listing) => {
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
	const asker = yield* CurrentPerson;
	const rows = ordered(tables, asker, listing);
	const start = position
		? rows.filter((row) => compare(listing)(positionOf(row, listing), position) <= 0).length
		: 0;
	const end = start + take;
	return {
		entries: rows
			.slice(start, end)
			.map((row) => ({ ...row, available: availableOn(Bookings, row, holds(asker)) })),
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
		Effect.map(
			Tables,
			(tables) => (filter) =>
				Effect.map(CurrentPerson, (asker) => matching(tables, asker, filter).length)
		)
	),
	BookingLastPage.toLayer(
		Effect.map(
			Tables,
			(tables) =>
				({ take, ...listing }) =>
					Effect.map(CurrentPerson, (asker) => {
						const rows = ordered(tables, asker, listing);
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
				const asker = yield* CurrentPerson;
				return latest && sees(asker, latest.event.booking)
					? {
							...named(tables, latest.event.booking),
							available: availableOn(Bookings, latest.event.booking, holds(asker)),
							removed: latest.event._tag === 'BookingRemoved',
							history: entries.map(({ event, envelope }, index) => ({
								event: HISTORY[event._tag],
								person: event.by.name,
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
	BookingActions.toLayer(
		Effect.succeed(() =>
			Effect.map(CurrentPerson, (asker) => availableAlone(Bookings, holds(asker)))
		)
	),
	BookingOptions.toLayer(
		Effect.map(
			Tables,
			({ rooms, persons, teams }) =>
				() =>
					Effect.map(CurrentPerson, (asker) => ({
						rooms: [...rooms.values()].sort(byName),
						persons: [...persons.values()]
							.filter(({ id }) => sees(asker, { personId: id }))
							.sort(byName)
							.map(({ id, name, teamIds }) => ({
								id,
								name,
								teams: teamIds.flatMap((teamId) => teams.get(teamId) ?? [])
							}))
					}))
		)
	)
);
