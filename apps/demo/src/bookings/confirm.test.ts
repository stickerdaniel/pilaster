import * as Effect from 'effect/Effect';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { expect, test, vi } from 'vitest';
import type { Booking } from '../booking.ts';
import { generateFixtures } from '../fixtures.ts';
import { button, surface, visit } from '../testing/app.ts';
import { startDemo } from '../testing/server.ts';
import { period } from './format.ts';

const { set } = Effect.runSync(generateFixtures(Date.UTC(2027, 0, 4, 12), 1000));
vi.setConfig({ testTimeout: 60_000 });

const [seeded] = set.bookings as [Booking];
const { id: bookingId, code, roomId, personId, teamId, start, end } = seeded;
const canceled: Booking = { ...seeded, status: 'canceled', revision: 3 };
const declined: Booking = { ...seeded, status: 'declined', revision: 2 };
const place = { bookingId, roomId };
const other = { bookingId: 'other', roomId };
const sameTime = { ...other, personId, teamId, start, end, code: '', reason: '' };

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

test.each([
	['canceled', canceled],
	['declined', declined]
])('a %s booking is confirmed only while no other booking has its room', (_, booking) =>
	run(
		Effect.gen(function* () {
			const { client } = yield* startDemo({ ...set, bookings: [booking] });
			const taken = { _tag: 'RoomOccupied', start, end };
			yield* client.SubmitBooking(sameTime);
			expect(yield* Effect.flip(client.ConfirmBooking(place))).toMatchObject(taken);
			yield* client.DeclineBooking({ ...other, message: 'Closed.' });
			const atLeast = yield* client.ConfirmBooking(place);
			expect(yield* client.BookingDetail.get(bookingId, { atLeast })).toMatchObject({
				booking: { status: 'confirmed', start, end, revision: booking.revision + 1 }
			});
			expect(yield* Effect.flip(client.ConfirmBooking(other))).toMatchObject(taken);
		})
	)
);

test('a person who confirms a canceled booking reads when the room is taken, and can change the time', () =>
	run(
		Effect.gen(function* () {
			const { url, client } = yield* startDemo({ ...set, bookings: [canceled] });
			const session = yield* visit(url, { url: `/bookings/${bookingId}` });
			yield* session.answered;
			yield* client.SubmitBooking(sameTime);
			yield* session.click(button('Confirm'));
			yield* session.click(button('Confirm booking'));
			yield* session.answered;
			const taken = period(start, end).replaceAll('\u00a0', ' ');
			yield* session
				.expect(Locator.inside(surface, HtmlLocator.role('alert')))
				.toHaveText(
					`${code} was not confirmedThe room is occupied on ${taken}. Edit the booking to choose another time or room.`
				);

			const later = { start: end, end: end + (end - start) };
			yield* client.ChangeBooking({ ...place, revision: canceled.revision, changes: later });
			yield* session.click(Locator.and(button('Close'), Locator.text('Close')));
			yield* session.answered;
			yield* session.click(button('Confirm'));
			yield* session.click(button('Confirm booking'));
			yield* session.answered;
			yield* session.expect(surface).toBeAbsent();
			yield* session.expect(button('Cancel booking')).toExist();
		})
	));
