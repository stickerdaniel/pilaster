import * as Effect from 'effect/Effect';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { expect, test } from 'vitest';
import type { Booking } from '../booking.ts';
import { generateRecords } from '../testing/records.ts';
import { button, surface, visit } from '../testing/app.ts';
import { heading, toast } from '../testing/orders.ts';
import { startDemo } from '../testing/server.ts';

const HOUR = 3_600_000;
const WEEK = 7 * 24 * HOUR;
const { set } = Effect.runSync(generateRecords());

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

const START = Date.UTC(2027, 0, 31, 22);
const bookingAt = (index: number, start: number, hours = 4): Booking => ({
	...(set.bookings[index] as Booking),
	roomId: '1',
	start,
	end: start + hours * HOUR,
	status: 'confirmed',
	revision: 2
});
const booking = bookingAt(0, START);
const place = { bookingId: booking.id, roomId: booking.roomId };
const repeat = { ...place, copyId: 'copy', every: 'week', times: 3, leaveOut: false } as const;

const demoWith = (...bookings: readonly Booking[]) => startDemo({ ...set, bookings });
type Demo = Effect.Success<ReturnType<typeof startDemo>>;

const listed = ({ client }: Demo) =>
	Effect.map(
		client.BookingPage({
			search: '',
			sortBy: 'start',
			descending: false,
			after: null,
			take: 25
		}),
		({ entries }) => entries
	);

const dates = (times: readonly number[]) =>
	times.map((time) => new Date(time).toISOString().slice(0, 16));

const refusedWith = <A, E extends object, R>(sent: Effect.Effect<A, E, R>) =>
	Effect.flip(Effect.asVoid(sent));

test('a monthly repetition keeps the time of day, the length and the status, and ends on the last day of a short month', () =>
	run(
		Effect.gen(function* () {
			const demo = yield* demoWith(booking);
			const { reply } = yield* demo.client.RepeatBooking({ ...repeat, every: 'month' });
			expect(dates(reply.starts)).toEqual([
				'2027-02-28T22:00',
				'2027-03-31T22:00',
				'2027-04-30T22:00'
			]);
			const [, ...copies] = yield* listed(demo);
			expect(copies.map(({ start }) => start)).toEqual(reply.starts);
			const { personId, teamId, reason, status } = booking;
			for (const copy of copies)
				expect(copy).toMatchObject({
					personId,
					teamId,
					reason,
					status,
					end: copy.start + 4 * HOUR
				});
			expect(copies.map(({ code }) => code)).toEqual(['BK-2', 'BK-3', 'BK-4']);
			const seen = yield* demo.client.BookingRecord({ bookingId: copies[0]?.id ?? '' });
			expect(seen?.history.map(({ event }) => event)).toEqual(['confirmed', 'requested']);
		})
	));

test('a requested booking has requested copies', () =>
	run(
		Effect.gen(function* () {
			const demo = yield* demoWith({ ...booking, status: 'requested', revision: 1 });
			yield* demo.client.RepeatBooking(repeat);
			expect((yield* listed(demo)).map(({ status }) => status)).toEqual(
				Array.from({ length: 4 }, () => 'requested')
			);
		})
	));

test('a booking longer than a day leaves out the days on which its own copies are in the room', () =>
	run(
		Effect.gen(function* () {
			const { client } = yield* demoWith(bookingAt(0, START, 30));
			const daily = { ...repeat, every: 'day' } as const;
			expect(yield* refusedWith(client.RepeatBooking(daily))).toMatchObject({
				_tag: 'TimesOccupied',
				free: 1
			});
			const { reply } = yield* client.RepeatBooking({ ...daily, leaveOut: true });
			expect(dates(reply.starts)).toEqual(['2027-02-02T22:00']);
		})
	));

test('a repetition changes no booking that has its ID already', () =>
	run(
		Effect.gen(function* () {
			const demo = yield* demoWith(booking);
			yield* demo.client.RepeatBooking(repeat);
			const before = yield* listed(demo);
			expect(
				yield* refusedWith(demo.client.RepeatBooking({ ...repeat, every: 'month' }))
			).toMatchObject({ _tag: 'BookingExists' });
			expect(yield* listed(demo)).toEqual(before);
		})
	));

test('occupied times are named, and the others are booked once the person leaves them out', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* demoWith(booking, bookingAt(1, START + 2 * WEEK - HOUR));
			const session = yield* visit(url);
			yield* session.answered;
			yield* session.pick(booking.id, 'Repeat');
			yield* session.type(HtmlLocator.label('New bookings'), '3');
			yield* session.click(button('Repeat booking'));
			yield* session.answered;
			const named = Locator.inside(
				surface,
				Locator.text('The room is occupied on Feb 14.', { exact: false })
			);
			yield* session.expect(named).toExist();
			yield* session.click(HtmlLocator.label('Leave out occupied times'));
			yield* session.expect(named).toBeAbsent();
			yield* session.click(button('Repeat booking'));
			yield* session.answered;
			yield* session.expect(surface).toBeAbsent();
			yield* session.expect(Locator.text(`${booking.code} repeated`)).toExist();
			yield* session.expect(Locator.text('New bookings on Feb 7 and Feb 21.')).toExist();
			for (const code of ['BK-3', 'BK-4'])
				yield* session.expect(HtmlLocator.role('link', { name: code })).toExist();
		})
	));

test('a repetition without a free time is refused also when occupied times are left out', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* demoWith(booking, bookingAt(1, START + WEEK));
			const session = yield* visit(url, { url: `/bookings/${booking.id}` });
			yield* session.answered;
			yield* session.click(button('Repeat'));
			yield* session.click(HtmlLocator.label('Leave out occupied times'));
			yield* session.click(button('Repeat booking'));
			yield* session.answered;
			yield* session
				.expect(Locator.inside(surface, Locator.text('No time is free.', { exact: false })))
				.toExist();
		})
	));

test('a code that is sent again stands in the history of the booking', () =>
	run(
		Effect.gen(function* () {
			const { url, client } = yield* demoWith(booking);
			const session = yield* visit(url, { url: `/bookings/${booking.id}` });
			yield* session.answered;
			yield* session.click(button('Resend code'));
			yield* session.click(button('Send code'));
			yield* session.answered;
			yield* session.expect(Locator.text(`${booking.code} sent again`)).toExist();
			yield* session.expect(Locator.inside(Locator.tag('ol'), Locator.text('Code sent'))).toExist();
			yield* client.CancelBooking(place);
			expect(yield* refusedWith(client.ResendCode(place))).toMatchObject({
				_tag: 'StatusRefused',
				status: 'canceled'
			});
		})
	));

const LIST = '/bookings?status=confirmed';

interface Asked {
	readonly tag: string;
	readonly payload: {
		readonly input?: { readonly bookingId?: string };
		readonly atLeast?: ReadonlyArray<{ readonly stream: string }>;
	};
}

for (const loses of [false, true])
	test(`a person who repeats a booking once stands on the new one${loses ? ' also when the first answer gets lost' : ''}`, () =>
		run(
			Effect.gen(function* () {
				const demo = yield* demoWith(booking);
				const session = yield* visit(demo.url, { url: LIST });
				yield* session.answered;
				if (loses) yield* demo.dropReplyTo('RepeatBooking');
				yield* session.pick(booking.id, 'Repeat');
				yield* session.type(HtmlLocator.label('New bookings'), '1');
				yield* session.click(button('Repeat booking'));
				yield* session.progressed;
				yield* session.wait('1 second');
				yield* session.answered;
				const copy = (yield* listed(demo)).find(({ id }) => id !== booking.id);
				expect(new Set(session.commandIds('RepeatBooking')).size).toBe(1);
				expect(session.history.entries()).toEqual([LIST, `/bookings/${copy?.id}`]);
				yield* session.expect(heading).toHaveText(new RegExp(`${copy?.code}`));
				yield* session.expect(toast).toHaveText(/repeated.*New booking on Feb 7/);
				yield* session.expect(surface).toBeAbsent();
				session.history.go(-1);
				yield* session.answered;
				expect(session.history.current().url).toBe(LIST);
				yield* session.expect(surface).toBeAbsent();
			})
		));

test('a person who makes several bookings stays in the list', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* demoWith(booking);
			const session = yield* visit(url, { url: LIST });
			yield* session.answered;
			yield* session.pick(booking.id, 'Repeat');
			yield* session.type(HtmlLocator.label('New bookings'), '2');
			yield* session.click(button('Repeat booking'));
			yield* session.answered;
			yield* session.expect(toast).toHaveText(/New bookings on Feb 7 and Feb 14/);
			expect(session.history.entries()).toEqual([LIST]);
		})
	));

test('the page of the new booking waits until the booking can be read', () =>
	run(
		Effect.gen(function* () {
			const demo = yield* demoWith(booking);
			const session = yield* visit(demo.url, { url: LIST });
			yield* session.answered;
			yield* session.pick(booking.id, 'Repeat');
			yield* session.type(HtmlLocator.label('New bookings'), '1');
			yield* session.click(button('Repeat booking'));
			yield* session.answered;
			const id = session.history.current().url.replace('/bookings/', '');
			const reads = demo.traffic
				.map(({ asked }) => JSON.parse(asked) as Asked)
				.filter(({ tag, payload }) => tag === 'BookingRecord' && payload.input?.bookingId === id);
			expect(reads.length).toBeGreaterThan(0);
			for (const { payload } of reads)
				expect(payload.atLeast?.map(({ stream }) => stream)).toContain(
					`RoomCalendar/${booking.roomId}`
				);
		})
	));
