import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import * as AsyncResult from 'effect/reactivity/AsyncResult';
import * as Schema from 'effect/Schema';
import { Query } from 'effect/ui';
import { HistoryEntry, type Filtered, type Found, type Listing, type Row } from '#repo/core';
import { connect } from '#repo/source-domain';
import { Caller, fresh, queriesOf } from '#repo/ui';
import { carry } from '../acting.ts';
import { BookingDetail } from '../booking.ts';
import { DemoApi } from '../demo.ts';
import {
	BookingOptions,
	BookingRow,
	Directory,
	type BookingDetails,
	type CHANGEABLE,
	type HISTORY
} from '../queries.ts';
import { Bookings } from './Bookings.ts';

const demo = connect(DemoApi);

const filterOf = ({ search, filters }: Filtered<typeof Bookings>) => ({
	search,
	status: filters.status ?? null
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

const EVENTS: Readonly<Record<(typeof HISTORY)[keyof typeof HISTORY], string>> = {
	requested: 'Requested',
	changed: 'Changed',
	confirmed: 'Confirmed',
	declined: 'Declined',
	canceled: 'Canceled',
	removed: 'Removed'
};

const CHANGED: Readonly<Record<(typeof CHANGEABLE)[number], string>> = {
	person: 'Person',
	team: 'Team',
	start: 'Start',
	end: 'End',
	code: 'Code',
	reason: 'Reason'
};

const foundOf = ({ removed, history, ...row }: BookingDetails) => ({
	...rowOf(row),
	removed,
	history: history.map(({ event, changes, ...entry }) => ({
		...entry,
		title: EVENTS[event],
		changes: changes.map(({ field, ...values }) => ({ title: CHANGED[field], ...values }))
	}))
});

const labelled = (records: ReadonlyArray<{ readonly id: string; readonly name: string }>) =>
	records.map(({ id, name }) => ({ id, label: name }));

export const bookings = queriesOf(Bookings);

export const BookingSource = Layer.effect(
	bookings.Source,
	demo.source(Bookings, {
		list: (listing, after) => ({ ...listingOf(listing), after }),
		total: filterOf,
		lastPage: listingOf,
		record: (bookingId) => ({ bookingId }),
		row: rowOf,
		found: foundOf,
		refusedCursor: 'CursorRefused',
		watch: BookingDetail,
		available: (available) => available,
		choices: {
			input: () => ({}),
			entries: ({ rooms, persons }, field, { search, values }) => {
				const person = persons.find(({ id }) => id === values.personId);
				const records =
					field === 'roomId' ? rooms : field === 'personId' ? persons : (person?.teams ?? []);
				const term = search.trim().toLowerCase();
				const entries = labelled(records).filter(({ label }) => label.toLowerCase().includes(term));
				return { entries, complete: term === '' };
			}
		}
	})
).pipe(Layer.provide(demo.layer));

export class ReadBookingOptions extends Query.Service<ReadBookingOptions>()(
	'bookings/ReadBookingOptions',
	{ success: Directory, error: Schema.Struct({ _tag: Schema.String }), ...fresh }
) {
	static readonly layer = this.toLayer(
		Effect.map(
			Caller,
			({ whileSignedIn }) =>
				() =>
					whileSignedIn(demo.ask(BookingOptions, {}))
		)
	);
}

export class ApiUrl extends Context.Service<ApiUrl, string>()('demo/ApiUrl') {}

const DemoClient = Layer.unwrap(
	Effect.gen(function* () {
		const { token } = yield* Caller;
		return DemoApi.layerClientHttp(yield* ApiUrl).pipe(Layer.provide(carry(token)));
	})
);

export const readsFor = (person: string) =>
	Layer.merge(bookings.layer, ReadBookingOptions.layer).pipe(
		Layer.provide(BookingSource),
		Layer.provide(demo.layer),
		Layer.provide(DemoClient),
		Layer.provideMerge(Caller.layer(person))
	);

export const bookingOf = ({ record, labels, available }: Row<typeof Bookings>): BookingRow => ({
	...record,
	room: labels.roomId ?? '',
	person: labels.personId ?? '',
	team: labels.teamId ?? '',
	available
});

export const labelIn =
	({ room, person, team }: Pick<BookingRow, 'room' | 'person' | 'team'>) =>
	(field: string) =>
		new Map([
			['roomId', room],
			['personId', person],
			['teamId', team]
		]).get(field) ?? '';

export const ShownBooking = Schema.Struct({
	...BookingRow.fields,
	removed: Schema.Boolean,
	history: Schema.Array(HistoryEntry)
});
export type ShownBooking = typeof ShownBooking.Type;

export const shownIn = (
	result: AsyncResult.AsyncResult<Found<typeof Bookings> | null, unknown>
): ShownBooking | null => {
	const found = Option.getOrNull(AsyncResult.value(result));
	return found && { ...bookingOf(found), removed: found.removed, history: found.history };
};
