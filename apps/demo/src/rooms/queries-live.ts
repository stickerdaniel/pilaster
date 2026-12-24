import * as DateTime from 'effect/DateTime';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Struct from 'effect/Struct';
import { accessOf, availableAlone, availableOn, hiddenIn, seenBy } from '#repo/core';
import { CurrentPerson, holds } from '../acting.ts';
import type { Room } from '../directory.ts';
import { pagesIn } from '../paging.ts';
import { blocksClosing, RoomDetail } from '../room.ts';
import { Tables } from '../tables.ts';
import {
	FieldUnseen,
	RoomActions,
	RoomCount,
	RoomDetails,
	RoomLastPage,
	RoomPage
} from './queries.ts';
import { Rooms } from './Rooms.ts';

type Asker = CurrentPerson['Service'];
type Filter = (typeof RoomCount)['~input'];
type Listing = Omit<(typeof RoomLastPage)['~input'], 'take'>;

const EVENTS = { RoomAdded: 'Added', RoomChanged: 'Changed', RoomClosed: 'Closed' } as const;

const seesRate = (person: Asker, values: Room) =>
	accessOf(Rooms, 'rate', { person, values }) !== 'hidden';

const rowFor = (asker: Asker, room: Room) => ({
	...room,
	rate: seesRate(asker, room) ? room.rate : null,
	available: availableOn(Rooms, room, holds(asker), { Close: blocksClosing })
});

const matching = Effect.fn(function* (
	{ rooms }: Tables['Service'],
	{ search, icom, status }: Filter,
	sort?: { readonly by: string }
) {
	const asker = yield* CurrentPerson;
	const field = hiddenIn(Rooms, asker, { search, filters: { icom, status }, sort });
	if (field) return yield* new FieldUnseen({ field });
	const term = search.trim().toLowerCase();
	const searched = seenBy(Rooms, asker).search as ReadonlyArray<keyof Room>;
	return [...rooms.values()].filter(
		(room) =>
			(term === '' || searched.some((field) => String(room[field]).toLowerCase().includes(term))) &&
			(icom === null || room.icom === icom) &&
			(status === null || room.status === status)
	);
});

const pagesOf = (tables: Tables['Service'], { sortBy, descending, ...filter }: Listing) =>
	Effect.map(matching(tables, filter, { by: sortBy }), (rooms) =>
		pagesIn(rooms, (room) => room[sortBy] ?? -1, descending)
	);

const changesBetween = (asker: Asker, before: Room, after: Room) =>
	Struct.keys(after).flatMap((field) =>
		before[field] === after[field] ||
		(field === 'rate' && ![before, after].every((room) => seesRate(asker, room)))
			? []
			: [{ field, before: before[field], after: after[field] }]
	);

export const RoomQueriesLive = Layer.mergeAll(
	RoomPage.toLayer(
		Effect.map(Tables, (tables) =>
			Effect.fn(function* ({ after, take, ...listing }) {
				const asker = yield* CurrentPerson;
				const pages = yield* pagesOf(tables, listing);
				const { entries, ...cursors } = yield* pages.page(after, take);
				return { entries: entries.map((room) => rowFor(asker, room)), ...cursors };
			})
		)
	),
	RoomCount.toLayer(
		Effect.map(
			Tables,
			(tables) => (filter) => Effect.map(matching(tables, filter), ({ length }) => length)
		)
	),
	RoomLastPage.toLayer(
		Effect.map(
			Tables,
			(tables) =>
				({ take, ...listing }) =>
					Effect.map(pagesOf(tables, listing), (pages) => pages.lastCursor(take))
		)
	),
	RoomDetails.toLayer(
		Effect.map(RoomDetail, (details) =>
			Effect.fn(function* ({ roomId }) {
				const { entries } = yield* details.list(roomId, { order: 'desc' });
				const [latest] = entries;
				const asker = yield* CurrentPerson;
				return latest
					? {
							...rowFor(asker, latest.event.room),
							history: entries.map(({ event, envelope }, index) => ({
								title: EVENTS[event._tag],
								person: event.by.name,
								message: null,
								changes:
									event._tag === 'RoomChanged'
										? changesBetween(
												asker,
												entries[index + 1]?.event.room ?? event.room,
												event.room
											)
										: [],
								at: DateTime.toEpochMillis(envelope.at)
							}))
						}
					: null;
			})
		)
	),
	RoomActions.toLayer(
		Effect.succeed(() => Effect.map(CurrentPerson, (asker) => availableAlone(Rooms, holds(asker))))
	)
);
