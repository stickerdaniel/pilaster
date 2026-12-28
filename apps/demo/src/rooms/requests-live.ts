import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import { CurrentPerson } from '../acting.ts';
import { matching, namesFor } from '../queries-live.ts';
import { Tables } from '../tables.ts';
import { RequestCount, RequestLastPage, RequestPage } from './requests.ts';

const chosen = Effect.fn(function* (
	tables: Tables['Service'],
	{ search, filters }: (typeof RequestCount)['~input']
) {
	const asker = yield* CurrentPerson;
	return yield* matching(tables, asker, { search, status: ['requested'], ...filters });
});

export const RequestsLive = Layer.mergeAll(
	RequestPage.toLayer(
		Effect.map(Tables, (tables) =>
			Effect.fn(function* ({ sort, after, take, ...filtered }) {
				const selection = yield* chosen(tables, filtered);
				const { entries, ...cursors } = yield* tables.bookings.page(selection, sort, after, take);
				const namesOf = yield* namesFor(tables, entries);
				return {
					...cursors,
					entries: entries.map((booking) => {
						const { id, roomId, start, personId } = booking;
						const { room, person } = namesOf(booking);
						return {
							record: { id, roomId, start, personId },
							labels: { roomId: room, personId: person }
						};
					})
				};
			})
		)
	),
	RequestCount.toLayer(
		Effect.map(
			Tables,
			(tables) => (filtered) => Effect.flatMap(chosen(tables, filtered), tables.bookings.count)
		)
	),
	RequestLastPage.toLayer(
		Effect.map(
			Tables,
			(tables) =>
				({ sort, take, ...filtered }) =>
					Effect.flatMap(chosen(tables, filtered), (selection) =>
						tables.bookings.lastCursor(selection, sort, take)
					)
		)
	)
);
