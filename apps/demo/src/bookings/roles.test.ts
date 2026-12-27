import * as Effect from 'effect/Effect';
import type * as Scope from 'effect/Scope';
import * as Struct from 'effect/Struct';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Booking } from '../booking.ts';
import type { Person } from '../directory.ts';
import { generateFixtures } from '../fixtures.ts';
import type { Room } from '../room.ts';
import { button, visit } from '../testing/app.ts';
import { startDemo } from '../testing/server.ts';
import { toInput } from './format.ts';

const HOUR = 3_600_000;
const RECEPTION = '10';
const PORTER = '13';
const { set } = Effect.runSync(generateFixtures(Date.UTC(2027, 0, 4, 12), 1000));
const few = { ...set, bookings: set.bookings.slice(0, 8) };
vi.setConfig({ testTimeout: 60_000 });
beforeEach(() => void vi.useFakeTimers({ toFake: ['Date'] }));
afterEach(() => void vi.useRealTimers());

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

const roomOf = ({ roomId }: Booking) => set.rooms.find(({ id }) => id === roomId) as Room;
const confirmed = few.bookings.filter(({ status }) => status === 'confirmed');
const atDoor = confirmed.find((booking) => roomOf(booking).icom) as Booking;
const inside = confirmed.find((booking) => !roomOf(booking).icom) as Booking;
const place = { bookingId: atDoor.id, roomId: atDoor.roomId };
const repetition = { ...place, copyId: 'copy', every: 'week', times: 1, leaveOut: false } as const;
const pageOf = ({ id }: Booking) => `/bookings/${id}`;
const heading = HtmlLocator.role('heading', { level: 1 });

const before = ({ start }: Booking) =>
	Effect.andThen(
		Effect.sync(() => vi.setSystemTime(start - HOUR)),
		startDemo(few)
	);

const listing = {
	search: '',
	status: null,
	sortBy: 'start',
	descending: false,
	after: null,
	take: 25
} as const;

const failureOf = <A, E extends { readonly _tag: string }, R>(sent: Effect.Effect<A, E, R>) =>
	Effect.map(Effect.flip(Effect.asVoid(sent)), ({ _tag }) => _tag);

test('the reception reads every booking, and gets no action on one and no reason', () =>
	run(
		Effect.gen(function* () {
			const { url, client, clientOf } = yield* before(atDoor);
			const reception = yield* clientOf(RECEPTION);
			const absent = { _tag: 'Absent' };
			const none = {
				Edit: absent,
				Confirm: absent,
				Decline: absent,
				Finish: absent,
				Repeat: absent,
				Resend: absent,
				Cancel: absent,
				Remove: absent
			};
			const { entries } = yield* reception.BookingPage(listing);
			expect(entries).toHaveLength(few.bookings.length);
			for (const { available } of entries) expect(available).toEqual(none);
			const seen = yield* reception.BookingRecord({ bookingId: atDoor.id });
			expect(seen?.available).toEqual(none);
			const office = yield* client.BookingRecord({ bookingId: atDoor.id });
			expect(office?.available.Finish).toMatchObject({
				_tag: 'Blocked',
				reason: { start: atDoor.start }
			});

			const session = yield* visit(url, { person: RECEPTION, url: pageOf(atDoor) });
			yield* session.answered;
			yield* session.expect(heading).toHaveText(atDoor.code);
			for (const action of ['Edit', 'Finish', 'Cancel booking', 'Repeat', 'Resend code', 'Remove'])
				yield* session.expect(button(action)).toBeAbsent();
		})
	));

test('the server refuses each change of a booking that the reception sends by hand', () =>
	run(
		Effect.gen(function* () {
			const { client, clientOf } = yield* before(atDoor);
			const reception = yield* clientOf(RECEPTION);
			const member = yield* clientOf(atDoor.personId === '6' ? '9' : '6');
			const sent = yield* Effect.all([
				failureOf(reception.ChangeBooking({ ...place, revision: 2, changes: { reason: 'Mine' } })),
				failureOf(reception.CancelBooking(place)),
				failureOf(reception.RemoveBooking(place)),
				failureOf(reception.ConfirmBooking(place)),
				failureOf(reception.DeclineBooking({ ...place, message: 'No' })),
				failureOf(reception.FinishBooking(place)),
				failureOf(reception.RepeatBooking(repetition)),
				failureOf(reception.ResendCode(place)),
				failureOf(member.ConfirmBooking(place)),
				failureOf(member.DeclineBooking({ ...place, message: 'No' })),
				failureOf(member.FinishBooking(place)),
				failureOf(member.RepeatBooking(repetition)),
				failureOf(member.ResendCode(place))
			]);
			expect(new Set(sent)).toEqual(new Set(['NotAllowed']));
			const kept = yield* client.BookingRecord({ bookingId: atDoor.id });
			expect(kept).toMatchObject({ status: 'confirmed', reason: atDoor.reason });
			expect(kept?.history).toHaveLength(2);
		})
	));

test('a porter opens the booking of a room with an intercom and no other, and gets no list', () =>
	run(
		Effect.gen(function* () {
			const { url, clientOf } = yield* before(atDoor);
			const porter = yield* clientOf(PORTER);
			const refused = yield* Effect.all([
				failureOf(porter.BookingPage(listing)),
				failureOf(porter.BookingPageWithoutWait(listing)),
				failureOf(porter.BookingLastPage(Struct.omit(listing, ['after']))),
				failureOf(porter.BookingCount(Struct.pick(listing, ['search', 'status']))),
				failureOf(porter.BookingTally({ search: '', status: null, by: null })),
				failureOf(porter.BookingOptions({})),
				failureOf(porter.BookingActions({})),
				failureOf(porter.RemoveBooking(place))
			]);
			expect(new Set(refused)).toEqual(new Set(['NotAllowed']));
			expect(yield* porter.BookingRecord({ bookingId: atDoor.id })).toMatchObject({
				code: atDoor.code
			});
			expect((yield* porter.BookingDetail.get(atDoor.id))?.booking.id).toBe(atDoor.id);
			expect(yield* porter.BookingRecord({ bookingId: inside.id })).toBeNull();
			expect(yield* failureOf(porter.BookingDetail.get(inside.id))).toBe('BookingHidden');
			expect(yield* failureOf(porter.BookingDetail.get('nowhere'))).toBe('BookingHidden');
			expect(yield* failureOf(porter.BookingDetail.list(atDoor.id))).toBe('BookingHidden');

			const session = yield* visit(url, { person: PORTER, url: pageOf(atDoor) });
			yield* session.answered;
			yield* session.expect(heading).toHaveText(atDoor.code);
			yield* session.expect(button('Remove')).toBeAbsent();
			const path = HtmlLocator.role('navigation', { name: 'Breadcrumb' });
			yield* session.expect(Locator.inside(path, Locator.text('Bookings'))).toExist();
			yield* session.expect(HtmlLocator.role('link', { name: 'Bookings' })).toBeAbsent();
			yield* session.follow(pageOf(inside));
			yield* session.answered;
			yield* session.expect(heading).toHaveText('Booking not found');
			yield* session.follow('/bookings');
			yield* session.answered;
			yield* session.expect(Locator.text('You do not have the right to see bookings.')).toExist();
		})
	));

test('a room that gets an intercom tells a porter nothing that its bookings had before', () =>
	run(
		Effect.gen(function* () {
			const { url, client, clientOf } = yield* before(inside);
			const porter = yield* clientOf(PORTER);
			const { id: bookingId, roomId } = inside;
			const edit = { bookingId, roomId };
			const noted = { reason: 'Talks with a rival' };
			yield* client.ChangeBooking({ ...edit, revision: 2, changes: noted });
			yield* client.ChangeBooking({ ...edit, revision: 3, changes: { reason: '' } });
			const atLeast = yield* client.ChangeRoom({ roomId, changes: { icom: true } });
			yield* client.RoomDetails({ id: roomId }, { atLeast });
			const seen = yield* porter.BookingRecord({ bookingId });
			expect(seen).toMatchObject({ code: inside.code, reason: '' });
			expect(seen?.history).toHaveLength(4);
			expect(JSON.stringify(seen)).not.toContain(noted.reason);

			const session = yield* visit(url, { person: PORTER, url: pageOf(inside) });
			yield* session.answered;
			yield* session.expect(heading).toHaveText(inside.code);
			yield* session.expect(Locator.text(noted.reason)).toBeAbsent();
		})
	));

test('a booking that moves to an intercom tells a porter nothing from before, and is gone after it moves away', () =>
	run(
		Effect.gen(function* () {
			const { url, client, clientOf } = yield* before(atDoor);
			const porter = yield* clientOf(PORTER);
			const door = set.rooms.filter(({ icom }) => icom).at(-1) as Room;
			const { id: bookingId, roomId } = inside;
			const move = (from: string, revision: number, to: string) =>
				client.ChangeBooking({ bookingId, roomId: from, revision, changes: { roomId: to } });
			const noted = { reason: 'Talks with a rival' };
			yield* client.ChangeBooking({ bookingId, roomId, revision: 2, changes: noted });
			yield* client.ChangeBooking({ bookingId, roomId, revision: 3, changes: { reason: '' } });
			yield* move(roomId, 4, door.id);
			const seen = yield* porter.BookingRecord({ bookingId });
			expect(seen).toMatchObject({ roomId: door.id, reason: '' });
			expect(JSON.stringify(seen)).not.toContain(noted.reason);
			expect(JSON.stringify(seen)).not.toContain(roomOf(inside).name);

			const session = yield* visit(url, { person: PORTER, url: pageOf(inside) });
			yield* session.answered;
			yield* session.expect(heading).toHaveText(inside.code);
			yield* session.streamed;
			yield* move(door.id, 5, roomId);
			expect(yield* porter.BookingRecord({ bookingId })).toBeNull();
			yield* session.wait('2 seconds');
			yield* session.answered;
			yield* session.expect(heading).toHaveText('Booking not found');
		})
	));

const MEMBER = set.persons.find(
	({ role, teamIds }) => role === 'member' && teamIds.length > 1
) as Person;
const own: Booking = {
	...atDoor,
	id: 'own',
	code: 'BK-900',
	personId: MEMBER.id,
	teamId: MEMBER.teamIds[0] ?? '',
	start: atDoor.start + 48 * HOUR,
	end: atDoor.end + 48 * HOUR
};
const ownPlace = { bookingId: own.id, roomId: own.roomId, revision: 2 };

test('a member learns the time of a booking in the way, and nothing else about it', () =>
	run(
		Effect.gen(function* () {
			const { clientOf } = yield* startDemo({ ...few, bookings: [atDoor, own] });
			const member = yield* clientOf(MEMBER.id);
			const { start, end } = atDoor;
			const changes = { start, end };
			const sent = member.ChangeBooking({ ...ownPlace, changes });
			const refusal = yield* Effect.flip(Effect.asVoid(sent));
			expect({ ...refusal }).toEqual({ _tag: 'RoomOccupied', start, end });
		})
	));

test('a member gives their booking to a team of theirs and to no other', () =>
	run(
		Effect.gen(function* () {
			const { client, clientOf } = yield* startDemo({ ...few, bookings: [own] });
			const member = yield* clientOf(MEMBER.id);
			const [, second = ''] = MEMBER.teamIds;
			const foreign = set.teams.find(({ id }) => !MEMBER.teamIds.includes(id))?.id ?? '';
			const give = (teamId: string) => member.ChangeBooking({ ...ownPlace, changes: { teamId } });
			for (const teamId of [foreign, 'nowhere'])
				expect(yield* failureOf(give(teamId))).toBe('TeamRefused');
			yield* give(second);
			expect(yield* client.BookingRecord({ bookingId: own.id })).toMatchObject({ teamId: second });
		})
	));

test('a member changes the time of their own booking and not its room', () =>
	run(
		Effect.gen(function* () {
			const { url, clientOf } = yield* startDemo({ ...few, bookings: [own] });
			const member = yield* clientOf(MEMBER.id);
			expect((yield* member.BookingOptions({})).rooms).toEqual([]);
			for (const roomId of [inside.roomId, 'nowhere'])
				expect(yield* failureOf(member.ChangeBooking({ ...ownPlace, changes: { roomId } }))).toBe(
					'ReferenceRefused'
				);

			const session = yield* visit(url, { person: MEMBER.id, url: `${pageOf(own)}/edit` });
			yield* session.answered;
			const room = HtmlLocator.label('Room');
			yield* session.expect(room).toHaveValue(roomOf(own).name);
			yield* session.expect(room).toHaveAttribute('readonly', '');
			yield* session.type(HtmlLocator.label('End'), toInput(own.end + HOUR));
			yield* session.click(button('Save'));
			yield* session.answered;
			expect(session.inputs('ChangeBooking')).toMatchObject([{ changes: { end: own.end + HOUR } }]);
			yield* session.expect(Locator.text(`${own.code} saved`)).toExist();
		})
	));

test('a member keeps their new time in the form after the office moved the booking', () =>
	run(
		Effect.gen(function* () {
			const { url, client } = yield* startDemo({ ...few, bookings: [own] });
			const session = yield* visit(url, { person: MEMBER.id, url: `${pageOf(own)}/edit` });
			const save = Effect.andThen(session.click(button('Save')), session.answered);
			const alerts = Effect.sync(() =>
				session.root.all(HtmlLocator.role('alert')).map(Locator.textOf)
			);
			const end = toInput(own.end + HOUR);
			yield* session.answered;
			yield* session.type(HtmlLocator.label('End'), end);
			yield* session.type(HtmlLocator.label('Reason (optional)'), 'Pitch');
			const changes = { roomId: inside.roomId, reason: 'Talk' };
			yield* client.ChangeBooking({ ...ownPlace, changes });
			yield* save;
			const office = 'Arlo Ashdown changed the';
			expect(yield* alerts).toEqual([
				`${office} reason to "Talk". Save again to replace it with yours.`,
				`${own.code} was not saved${office} room to ${roomOf(inside).name}. Save again to keep your changes.`
			]);
			yield* session.expect(HtmlLocator.label('Room')).toHaveValue(roomOf(inside).name);
			yield* session.expect(HtmlLocator.label('End')).toHaveValue(end);
			yield* save;
			yield* session.expect(Locator.text(`${own.code} saved`)).toExist();
			expect(yield* client.BookingRecord({ bookingId: own.id })).toMatchObject({
				roomId: inside.roomId,
				end: own.end + HOUR,
				reason: 'Pitch'
			});
		})
	));
