import type * as Domain from '@alchemy.run/domain';
import * as Clock from 'effect/Clock';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import { availableAlone, availableOn, isPeriod, lengthOf } from '#repo/core';
import {
	eachOf,
	historyOf,
	oneOf,
	tallyOf,
	trendOf,
	type Selection,
	type Table
} from '#repo/source-domain';
import { CurrentPerson, holds, MayListBookings, MayOpenRooms, sees } from './acting.ts';
import { BookingDetail, BookingHidden, type Booking } from './booking.ts';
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
	BookingTally,
	HISTORY
} from './queries.ts';
import { Tables } from './tables.ts';

type Filter = (typeof BookingCount)['~input'];
type Listing = (typeof BookingList)['~input'];
type Asker = CurrentPerson['Service'];
type Named = Table<{ readonly id: string; readonly name: string }>;

const namesIn = (
	{ rooms, persons, teams }: Tables['Service'],
	by: (typeof BookingTally)['~input']['by'],
	parts: ReadonlyArray<{ readonly value: unknown }>
) => {
	if (by === null || by === 'status' || by === 'reason')
		return Effect.succeed(new Map<string, string>());
	const named: Pick<Named, 'all'> = { roomId: rooms, personId: persons, teamId: teams }[by];
	return Effect.map(
		named.all({ where: { id: { in: parts.map(({ value }) => String(value)) } } }),
		(rows) => new Map(rows.map(({ id, name }) => [id, name]))
	);
};

export const namesFor = Effect.fn(function* (
	{ rooms, persons, teams }: Tables['Service'],
	bookings: readonly Booking[]
) {
	const namesIn = (table: Pick<Named, 'all'>, key: 'roomId' | 'personId' | 'teamId') =>
		Effect.map(
			table.all({
				where: { id: { in: [...new Set(bookings.flatMap((booking) => booking[key] ?? []))] } }
			}),
			(rows) => new Map(rows.map(({ id, name }) => [id, name]))
		);
	const names = yield* Effect.all(
		{
			room: namesIn(rooms, 'roomId'),
			person: namesIn(persons, 'personId'),
			team: namesIn(teams, 'teamId')
		},
		{ concurrency: 'unbounded' }
	);
	return ({ roomId, personId, teamId }: Booking) => ({
		room: names.room.get(roomId) ?? '',
		person: names.person.get(personId) ?? '',
		team: (teamId && names.team.get(teamId)) ?? ''
	});
});

const inOrder = <E extends { readonly event: { readonly booking: Booking } }>(
	entries: readonly E[]
) => {
	const byRevision = new Map(entries.map((entry) => [entry.event.booking.revision, entry]));
	return [...byRevision].toSorted(([a], [b]) => b - a).map(([, entry]) => entry);
};

const editedIn = ({ roomId, personId, teamId, start, end, code, reason }: Booking) => ({
	roomId,
	personId,
	teamId,
	start,
	end,
	code,
	reason
});

const sightOf = Effect.fn(function* ({ rooms }: Tables['Service'], asker: Asker) {
	const doors = asker.role === 'porter' ? yield* rooms.all({ where: { icom: true } }) : [];
	const withIntercom = new Set(doors.map(({ id }) => id));
	return (booking: Booking | null) => sees(asker, booking, withIntercom);
});

const inSightOf = (asker: Asker) => (sees(asker, null) ? {} : { personId: asker.id });

export const matching = Effect.fn(function* (
	{ rooms, persons, teams }: Tables['Service'],
	asker: Asker,
	{
		search,
		status,
		time,
		start,
		roomId,
		personId,
		teamId,
		reason
	}: Filter & { readonly start?: Filter['time'] },
	ago = 0
): Effect.fn.Return<Selection<Booking>> {
	const term = search.trim().toLowerCase();
	const now = (yield* Clock.currentTimeMillis) - ago;
	const asked = oneOf({ status, roomId, personId, teamId, reason, start, end: time }, now);
	const { contains } = asked;
	const where = { AND: [inSightOf(asker), asked.where] };
	if (term === '') return { where, contains };
	const idsIn = (table: Pick<Named, 'all'>) =>
		Effect.map(table.all({ where: {}, search: { term, fields: ['name'], refers: {} } }), (rows) =>
			rows.map(({ id }) => id)
		);
	const refers = yield* Effect.all(
		{ roomId: idsIn(rooms), personId: idsIn(persons), teamId: idsIn(teams) },
		{ concurrency: 'unbounded' }
	);
	return { where, contains, search: { term, fields: [], refers } };
});

const orderOf = ({ sortBy, descending }: Listing) => ({ by: sortBy, descending });

const readPage = Effect.fn(function* (
	tables: Tables['Service'],
	listing: Listing,
	after: string | null,
	take: number
) {
	const asker = yield* CurrentPerson;
	const selection = yield* matching(tables, asker, listing);
	const { entries, ...cursors } = yield* tables.bookings.page(
		selection,
		orderOf(listing),
		after,
		take
	);
	const namesOf = yield* namesFor(tables, entries);
	const now = yield* Clock.currentTimeMillis;
	return {
		entries: entries.map((booking) => ({
			...booking,
			...namesOf(booking),
			available: availableOn(Bookings, booking, { holds: holds(asker), now })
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

export const BookingDetailLive = BookingDetail.toLayer(
	Effect.map(Tables, (tables) =>
		Effect.fn(function* ({ mode }, known) {
			const inSight = yield* sightOf(tables, yield* CurrentPerson);
			if (!['get', 'watch'].includes(mode) || !inSight(known?.booking ?? null))
				return yield* new BookingHidden();
		})
	)
);

export const QueriesLive = Layer.mergeAll(
	BookingList.toLayer(readList, pageSizes),
	BookingPage.toLayer(readBookingPage),
	BookingPageWithoutWait.toLayer(readBookingPage),
	BookingCount.toLayer(
		Effect.map(
			Tables,
			(tables) => (filter) =>
				Effect.flatMap(CurrentPerson, (asker) =>
					Effect.flatMap(matching(tables, asker, filter), tables.bookings.count)
				)
		)
	),
	BookingTally.toLayer(
		Effect.map(Tables, (tables) =>
			Effect.fn(function* ({ by, trend: asked, each, ...filter }) {
				const asker = yield* CurrentPerson;
				if (each)
					return yield* eachOf(tables.bookings, {
						selection: yield* matching(tables, asker, filter),
						each,
						now: yield* Clock.currentTimeMillis
					});
				const { time = [] } = filter;
				const trend = asked && trendOf(asked, time, yield* Clock.currentTimeMillis);
				const [period, ...others] = time.filter(isPeriod);
				const earlier = () => {
					if (trend)
						return trend.before
							? matching(tables, asker, { ...filter, time: [trend.before] })
							: undefined;
					return period && others.length === 0
						? matching(tables, asker, filter, lengthOf(period))
						: undefined;
				};
				const { parts, ...counted } = yield* tallyOf(tables.bookings, {
					selection: yield* matching(tables, asker, filter),
					before: yield* earlier() ?? Effect.succeed(null),
					by,
					trend
				});
				const names = yield* namesIn(tables, by, parts);
				return {
					...counted,
					parts: parts.map((part) => ({ ...part, label: names.get(String(part.value)) ?? null }))
				};
			})
		)
	),
	BookingLastPage.toLayer(
		Effect.map(
			Tables,
			(tables) =>
				({ take, ...listing }) =>
					Effect.flatMap(CurrentPerson, (asker) =>
						Effect.flatMap(matching(tables, asker, listing), (selection) =>
							tables.bookings.lastCursor(selection, orderOf(listing), take)
						)
					)
		)
	),
	BookingRecord.toLayer(
		Effect.gen(function* () {
			const tables = yield* Tables;
			const details = yield* BookingDetail;
			return Effect.fn(function* ({ bookingId }) {
				const { entries: log } = yield* details.list(bookingId, { order: 'desc' });
				const entries = inOrder(log);
				const [latest] = entries;
				const asker = yield* CurrentPerson;
				const inSight = yield* sightOf(tables, asker);
				if (!latest || !inSight(latest.event.booking)) return null;
				const namesOf = yield* namesFor(
					tables,
					entries.map(({ event }) => event.booking)
				);
				return {
					...latest.event.booking,
					...namesOf(latest.event.booking),
					available: availableOn(Bookings, latest.event.booking, {
						holds: holds(asker),
						now: yield* Clock.currentTimeMillis
					}),
					removed: latest.event._tag === 'BookingRemoved',
					history: historyOf(entries, {
						sees: ({ booking }) => holds(asker)(MayListBookings) && inSight(booking),
						valuesOf: ({ booking }) => editedIn(booking),
						nameIn: ({ booking }, field) => {
							const { room, person, team } = namesOf(booking);
							return { roomId: room, personId: person, teamId: team }[field as string];
						},
						messageOf: (event) => (event._tag === 'BookingDeclined' ? event.message : null)
					}).map(({ event, ...entry }) => ({ ...entry, event: HISTORY[event._tag] }))
				};
			});
		})
	),
	BookingActions.toLayer(
		Effect.succeed(() =>
			Effect.map(CurrentPerson, (asker) => availableAlone(Bookings, holds(asker)))
		)
	),
	BookingOptions.toLayer(
		Effect.map(Tables, ({ rooms, persons, teams }) =>
			Effect.fn(function* () {
				const asker = yield* CurrentPerson;
				const { personId } = inSightOf(asker);
				const known = yield* teams.all({ where: {} });
				const open = holds(asker)(MayOpenRooms)
					? yield* rooms.all({ where: { status: 'open' } })
					: [];
				const seen = yield* persons.all({ where: { id: personId } });
				return {
					rooms: open.toSorted(byName).map(({ id, name }) => ({ id, name })),
					persons: seen.toSorted(byName).map(({ id, name, teamIds }) => ({
						id,
						name,
						teams: teamIds.flatMap((teamId) => known.find(({ id }) => id === teamId) ?? [])
					}))
				};
			})
		)
	)
);
