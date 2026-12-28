import * as Effect from 'effect/Effect';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Booking } from '../booking.ts';
import { generateFixtures } from '../fixtures.ts';
import { button, visit } from '../testing/app.ts';
import { startDemo } from '../testing/server.ts';

const HOUR = 3_600_000;
const NOON = Date.UTC(2027, 0, 4, 12);
const { set } = Effect.runSync(generateFixtures(NOON, 1000));
beforeEach(() => {
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.setSystemTime(NOON);
});
afterEach(() => void vi.useRealTimers());

const bookingAt = (index: number, from: number, to: number): Booking => ({
	...(set.bookings[index] as Booking),
	start: NOON + from * HOUR,
	end: NOON + to * HOUR,
	status: 'requested',
	revision: 1
});
const few = { ...set, bookings: [bookingAt(0, -5, 0), bookingAt(1, -1, 1), bookingAt(2, 5, 6)] };

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

test('a booking is past from its end on, in the list, in its count and on the last page', () =>
	run(
		Effect.gen(function* () {
			const { client } = yield* startDemo(few);
			const read = Effect.fn(function* (time: 'past' | 'upcoming') {
				const filter = { search: '', time: [time] };
				const listing = { ...filter, sortBy: 'start', descending: false, take: 25 } as const;
				const { entries } = yield* client.BookingPage({ ...listing, after: null });
				return {
					ids: entries.map(({ id }) => id),
					count: yield* client.BookingCount(filter),
					last: yield* client.BookingLastPage(listing)
				};
			});
			expect(yield* read('past')).toEqual({ ids: ['1'], count: 1, last: null });
			expect(yield* read('upcoming')).toEqual({ ids: ['2', '3'], count: 2, last: null });
		})
	));

test('a booking that ends leaves the upcoming ones without a click', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const list = yield* visit(url, { measured: true });
			yield* list.answered;
			const press = Effect.fn(function* (target: Parameters<typeof list.click>[0]) {
				yield* list.click(target);
				yield* list.answered;
			});
			yield* press(button('Filter'));
			yield* press(HtmlLocator.role('option', { name: 'End' }));
			expect(list.codes()).toEqual(['1', '2', '3']);
			yield* press(button('Upcoming'));
			expect(list.history.current().url).toBe('/bookings?end=upcoming');
			expect(list.codes()).toEqual(['2', '3']);
			yield* list.expect(Locator.text('2 bookings')).toExist();

			vi.setSystemTime(NOON + HOUR);
			yield* list.wait('1 hour');
			yield* list.answered;
			expect(list.codes()).toEqual(['3']);
			yield* list.expect(Locator.text('1 booking')).toExist();

			yield* press(button('Past'));
			expect(list.codes()).toEqual(['1', '2']);
			yield* press(button('Past'));
			expect(list.codes()).toEqual(['1', '2', '3']);
		})
	));
