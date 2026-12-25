import * as Layer from 'effect/Layer';
import type { Filtered, Listing } from '#repo/core';
import { queriesOf } from '#repo/ui';
import { demo } from '../connection.ts';
import { RoomDetail } from '../room.ts';
import type { RoomRow } from './queries.ts';
import { Rooms } from './Rooms.ts';

const filterOf = ({ search, filters }: Filtered<typeof Rooms>) => ({
	search,
	icom: filters.icom ?? null,
	status: filters.status ?? null
});

const listingOf = (listing: Listing<typeof Rooms>) => ({
	...filterOf(listing),
	sortBy: listing.sort.by,
	descending: listing.sort.descending,
	take: listing.take
});

const rowOf = ({ available, ...record }: RoomRow) => ({ record, labels: {}, available });

export const RoomSource = Layer.effect(
	queriesOf(Rooms).Source,
	demo.source(Rooms, {
		list: (listing, after) => ({ ...listingOf(listing), after }),
		total: filterOf,
		lastPage: listingOf,
		record: (roomId) => ({ roomId }),
		row: rowOf,
		found: ({ history, ...row }) => ({ ...rowOf(row), removed: false, history }),
		refusedCursor: 'CursorRefused',
		watch: RoomDetail,
		available: (available) => available
	})
).pipe(Layer.provide(demo.layer));
