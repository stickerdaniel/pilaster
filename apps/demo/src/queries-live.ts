import type * as Domain from '@alchemy.run/domain';
import * as DateTime from 'effect/DateTime';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Struct from 'effect/Struct';
import { availableAlone, availableOn } from '#repo/core';
import { CurrentPerson, holds, sees } from './acting.ts';
import { BookingDetail, type Booking } from './booking.ts';
import { Bookings } from './bookings/Bookings.ts';
import { pagesIn } from './paging.ts';
import {
	BookingActions,
	BookingCount,
	BookingLastPage,
	BookingList,
	BookingOptions,
	BookingPage,
	BookingPageWithoutWait,
	BookingRecord,
	HISTORY
} from './queries.ts';
import { Tables } from './tables.ts';

type Filter = (typeof BookingCount)['~input'];
type Listing = (typeof BookingList)['~input'];
const nameIn = (table: ReadonlyMap<string, { readonly name: string }>, id: string) =>
	table.get(id)?.name ?? '';

type Asker = CurrentPerson['Service'];

const named = ({ rooms, persons, teams }: Tables['Service'], booking: Booking) => ({
	...booking,
	room: nameIn(rooms, booking.roomId),
	person: nameIn(persons, booking.personId),
	team: nameIn(teams, booking.teamId)
});

const SHOWN_AS = {
	personId: 'person',
	teamId: 'team',
	start: 'start',
	end: 'end',
	code: 'code',
	reason: 'reason'
} as const;

const changesBetween = (tables: Tables['Service'], earlier: Booking, later: Booking) => {
	const [before, after] = [named(tables, earlier), named(tables, later)];
	return Struct.keys(SHOWN_AS).flatMap((field) => {
		const name = SHOWN_AS[field];
		return before[name] === after[name]
			? []
			: [{ field, before: before[name], after: after[name] }];
	});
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

const pagesOf = (tables: Tables['Service'], asker: Asker, listing: Listing) =>
	pagesIn(matching(tables, asker, listing), (row) => row[listing.sortBy], listing.descending);

const readPage = Effect.fn(function* (
	tables: Tables['Service'],
	listing: Listing,
	after: string | null,
	take: number
) {
	const asker = yield* CurrentPerson;
	const { entries, ...cursors } = yield* pagesOf(tables, asker, listing).page(after, take);
	return {
		entries: entries.map((row) => ({
			...row,
			available: availableOn(Bookings, row, holds(asker))
		})),
		...cursors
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
					Effect.map(CurrentPerson, (asker) => pagesOf(tables, asker, listing).lastCursor(take))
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
						rooms: [...rooms.values()]
							.filter(({ status }) => status === 'open')
							.sort(byName)
							.map(({ id, name }) => ({ id, name })),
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
