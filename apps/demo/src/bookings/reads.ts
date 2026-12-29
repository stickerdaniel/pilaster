import * as Layer from 'effect/Layer';
import { wordsOf, type Filtered, type Listing, type Offers } from '#repo/core';
import { queriesOf } from '#repo/ui';
import { BookingDetail } from '../booking.ts';
import { demo } from '../connection.ts';
import type { BookingDetails, BookingRow, Directory } from '../queries.ts';
import { Bookings } from './Bookings.ts';

const filterOf = ({ search, filters: { end: time, ...others } }: Filtered<typeof Bookings>) => ({
	search,
	time,
	...others
});

const listingOf = (listing: Listing<typeof Bookings>) => ({
	...filterOf(listing),
	sortBy: listing.sort.by,
	descending: listing.sort.descending,
	take: listing.take
});

const rowOf = ({ room, person, team, available, ...record }: BookingRow) => ({
	record,
	labels: { roomId: room, personId: person, teamId: team },
	available
});

const foundOf = ({ removed, history, ...row }: BookingDetails) => ({
	...rowOf(row),
	removed,
	history: history.map(({ event, ...entry }) => ({
		...entry,
		title: event === 'changed' ? null : wordsOf(event)
	}))
});

const choicesIn = (
	{ rooms, persons }: Directory,
	field: string,
	{ search, values }: { readonly search: string; readonly values: { readonly personId?: unknown } }
): Offers => {
	const person = persons.find(({ id }) => id === values.personId);
	const seated = rooms.map(({ capacity, ...room }) => ({ ...room, note: `${capacity} seats` }));
	const records: ReadonlyArray<{
		readonly id: string;
		readonly name: string;
		readonly note?: string;
	}> = field === 'roomId' ? seated : field === 'personId' ? persons : (person?.teams ?? []);
	const term = search.trim().toLowerCase();
	const entries = records
		.map(({ id, name, note }) => ({ id, label: name, ...(note && { note }) }))
		.filter(({ label }) => label.toLowerCase().includes(term));
	return { entries, complete: term === '' };
};

export const bookings = queriesOf(Bookings);

export const BookingSource = Layer.effect(
	bookings.Source,
	demo.source(Bookings, {
		list: (listing, after) => ({ ...listingOf(listing), after }),
		listAt: (listing, place) => ({ ...listingOf(listing), after: place }),
		total: filterOf,
		lastPage: listingOf,
		record: (bookingId) => ({ bookingId }),
		row: rowOf,
		found: foundOf,
		refusedCursor: 'CursorRefused',
		watch: { view: BookingDetail, state: ({ record, removed }) => ({ booking: record, removed }) },
		available: (available) => available,
		choices: { input: () => ({}), entries: choicesIn },
		tally: ({ by, trend, each, ...filtered }) => ({
			...filterOf(filtered),
			by,
			...(trend && { trend }),
			...(each && { each })
		})
	})
).pipe(Layer.provide(demo.layer));
