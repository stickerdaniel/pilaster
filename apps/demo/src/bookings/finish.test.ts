import * as Effect from 'effect/Effect';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Booking } from '../booking.ts';
import type { TeamBooking } from '../fixtures.ts';
import { generateRecords } from '../testing/records.ts';
import { button, visit } from '../testing/app.ts';
import { startDemo } from '../testing/server.ts';
import { momentOf } from './format.ts';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const { set } = Effect.runSync(generateRecords());
beforeEach(() => void vi.useFakeTimers({ toFake: ['Date'] }));
afterEach(() => void vi.useRealTimers());

const seeded = set.bookings.slice(0, 8);
const confirmed = seeded.find(({ status }) => status === 'confirmed') as TeamBooking;
const requested = seeded.find(({ status }) => status === 'requested') as Booking;
const { id: bookingId, roomId, code, start } = confirmed;
const end = start + HOUR;
const few = {
	...set,
	bookings: seeded.map((booking) => (booking === confirmed ? { ...booking, end } : booking))
};
const place = { bookingId, roomId };
const BLOCKED = Locator.attr('aria-disabled', 'true');

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

const go = (time: number) => Effect.sync(() => vi.setSystemTime(time));

const demoAt = (time: number) => Effect.andThen(go(time), startDemo(few));

const pass = Effect.fn(function* (
	session: Effect.Success<ReturnType<typeof visit>>,
	duration: '10 minutes' | '1 hour'
) {
	yield* go(Date.now() + (duration === '1 hour' ? HOUR : 10 * MINUTE));
	yield* session.wait(duration);
	yield* session.answered;
});

const refusedWith = <A, E extends object, R>(sent: Effect.Effect<A, E, R>) =>
	Effect.flip(Effect.asVoid(sent));

test('a booking is finished between its start and its end, and the rest of its time is free', () =>
	run(
		Effect.gen(function* () {
			const { client } = yield* demoAt(start - 1);
			const finish = client.FinishBooking(place);
			expect(yield* refusedWith(finish)).toMatchObject({ _tag: 'NotStarted', start });
			yield* go(start + 10 * MINUTE + 1);
			const { booking } = (yield* finish).reply;
			const left = start + 10 * MINUTE;
			expect(booking).toMatchObject({ status: 'confirmed', start, end: left, revision: 3 });
			expect(yield* refusedWith(finish)).toMatchObject({ _tag: 'AlreadyOver', end: left });
			yield* client.SubmitBooking({
				...place,
				bookingId: 'next',
				personId: confirmed.personId,
				teamId: confirmed.teamId,
				start: left,
				end,
				code: '',
				reason: ''
			});
		})
	));

test('a booking that is finished in its first minute lasts one minute, also when it is sent twice', () =>
	run(
		Effect.gen(function* () {
			const { client } = yield* demoAt(start);
			const finish = Effect.map(client.FinishBooking(place), ({ reply }) => reply.booking);
			expect(yield* finish).toMatchObject({ start, end: start + MINUTE, revision: 3 });
			expect(yield* finish).toBeNull();
		})
	));

test('a booking that nobody confirmed is not finished', () =>
	run(
		Effect.gen(function* () {
			const { client } = yield* demoAt(requested.start);
			const { id, roomId } = requested;
			expect(yield* refusedWith(client.FinishBooking({ bookingId: id, roomId }))).toMatchObject({
				_tag: 'StatusRefused',
				status: 'requested'
			});
		})
	));

test('a new time from before the finish asks its person first', () =>
	run(
		Effect.gen(function* () {
			const { client } = yield* demoAt(start);
			yield* client.FinishBooking(place);
			yield* go(start + MINUTE);
			const later = { ...place, revision: 2, changes: { end: end + HOUR } };
			expect(yield* refusedWith(client.ChangeBooking(later))).toMatchObject({
				_tag: 'ChangedMeanwhile',
				booking: { end: start + MINUTE }
			});
		})
	));

test('the page offers Finish from the start to the end without a click', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* demoAt(start - 10 * MINUTE);
			const session = yield* visit(url, { url: `/bookings/${bookingId}` });
			yield* session.answered;
			const reason = Locator.text(`It starts ${momentOf(start, Date.now())}.`, { exact: false });
			const finish = button('Finish');
			yield* session.expect(reason).toExist();
			yield* session.expect(finish).toHaveAttribute('aria-disabled', 'true');
			yield* pass(session, '10 minutes');
			yield* session.expect(reason).toBeAbsent();
			yield* session.expect(Locator.and(finish, BLOCKED)).toBeAbsent();
			yield* session.expect(finish).toExist();
			yield* pass(session, '1 hour');
			yield* session.expect(finish).toBeAbsent();
			yield* session.expect(button('Cancel booking')).toExist();
		})
	));

test('an open menu turns Finish on at the start and off at the end', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* demoAt(start - 10 * MINUTE);
			const session = yield* visit(url);
			yield* session.answered;
			yield* session.click(button(`Actions for ${code}`));
			const finish = HtmlLocator.role('menuitem', { name: /^Finish/ });
			yield* session.expect(finish).toHaveAttribute('aria-disabled', 'true');
			yield* pass(session, '10 minutes');
			yield* session.expect(Locator.and(finish, BLOCKED)).toBeAbsent();
			yield* session.expect(finish).toExist();
			yield* pass(session, '1 hour');
			yield* session.expect(finish).toBeAbsent();
			yield* session.expect(HtmlLocator.role('menuitem', { name: 'Cancel booking' })).toExist();
		})
	));

test('a finished booking shows its new end and who finished it', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* demoAt(start + 10 * MINUTE);
			const session = yield* visit(url, { url: `/bookings/${bookingId}` });
			yield* session.answered;
			yield* session.click(button('Finish'));
			yield* session.click(button('Finish booking'));
			yield* session.answered;
			yield* session.expect(Locator.text(`${code} finished`)).toExist();
			const entries = session.root
				.all(Locator.inside(Locator.tag('ol'), Locator.tag('li')))
				.map(Locator.textOf);
			expect(entries.some((text) => /AshdownFinishedEnd .*changed to/.test(text))).toBe(true);
			yield* session.expect(button('Finish')).toBeAbsent();
		})
	));
