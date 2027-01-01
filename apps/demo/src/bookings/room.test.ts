import { Story } from '@alchemy.run/domain/Story';
import * as Effect from 'effect/Effect';
import * as Latch from 'effect/Latch';
import * as Layer from 'effect/Layer';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { expect, test } from 'vitest';
import { RecordStore } from '#repo/source-domain';
import { CurrentPerson } from '../acting.ts';
import {
	BookingArrived,
	BookingChanged,
	BookingDetail,
	BookingRemoved,
	BookingSubmitted,
	RoomCalendar,
	type Booking
} from '../booking.ts';
import { Demo, DemoHandlers } from '../demo.ts';
import { FilesLive } from '../files.ts';
import type { TeamBooking } from '../fixtures.ts';
import { generateRecords } from '../testing/records.ts';
import { BookingList, BookingRecord, type BookingDetails } from '../queries.ts';
import { RoomAdded, RoomRecord } from '../room.ts';
import { BookingIndexGate, Tables } from '../tables.ts';
import { MemorySecrets } from '../vault.ts';
import { button, surface, visit } from '../testing/app.ts';
import { startDemo } from '../testing/server.ts';
import { toInput } from './format.ts';

const HOUR = 3_600_000;
const { set } = Effect.runSync(generateRecords());
const few = { ...set, bookings: set.bookings.slice(0, 8) };

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

const target = few.bookings.find(({ status }) => status === 'confirmed') as TeamBooking;
const other = few.bookings.find(
	({ id, status }) => id !== target.id && status === 'confirmed'
) as Booking;
const { id: bookingId, roomId: from, revision, start, end, personId, teamId } = target;
const [to, third] = set.rooms.slice(20).flatMap(({ id, icom }) => (icom ? [] : [id])) as [
	string,
	string
];
const roomNamed = (id: string) => set.rooms.find((room) => room.id === id)?.name ?? '';
const personNamed = (id: string) => set.persons.find((person) => person.id === id)?.name ?? '';

const everything = { search: '', sortBy: 'start', descending: false } as const;

type Client = Effect.Success<ReturnType<typeof startDemo>>['client'];
type Changes = Parameters<Client['ChangeBooking']>[0]['changes'];

const editIn = (client: Client, roomId: string, seen: number, changes: Changes) =>
	client.ChangeBooking({ bookingId, roomId, revision: seen, changes });

const isFree = (client: Client, roomId: string) =>
	client
		.SubmitBooking({
			bookingId: `into ${roomId}`,
			roomId,
			personId,
			teamId,
			start,
			end,
			code: '',
			reason: ''
		})
		.pipe(Effect.match({ onSuccess: () => true, onFailure: ({ _tag }) => _tag }));

test('a booking that changes its room frees the old one and holds the new one', () =>
	run(
		Effect.gen(function* () {
			const { client } = yield* startDemo(few);
			const { reply, commits: atLeast } = yield* editIn(client, from, revision, { roomId: to });
			expect(reply.booking).toEqual({ ...target, roomId: to, revision: revision + 1 });
			const { entries } = yield* client.BookingList(everything, { atLeast });
			expect(entries).toHaveLength(8);
			expect(entries.find(({ id }) => id === bookingId)).toMatchObject({ roomId: to });
			const record = yield* client.BookingRecord({ bookingId }, { atLeast });
			expect(record).toMatchObject({ roomId: to, room: roomNamed(to), revision: revision + 1 });
			expect(record?.history.map(({ event }) => event)).toEqual([
				'changed',
				'confirmed',
				'requested'
			]);
			expect(record?.history[0]?.changes).toEqual([
				{ field: 'roomId', before: roomNamed(from), after: roomNamed(to) }
			]);
			expect(yield* isFree(client, to)).toBe('RoomOccupied');
			expect(yield* isFree(client, from)).toBe(true);
		})
	));

test('a refused change of the room leaves both calendars as they were', () =>
	run(
		Effect.gen(function* () {
			const { client } = yield* startDemo(few);
			yield* client.CloseRoom({ roomId: third });
			const refused = (changes: Changes) => Effect.flip(editIn(client, from, revision, changes));
			expect(
				yield* refused({ roomId: other.roomId, start: other.start, end: other.end })
			).toMatchObject({ _tag: 'RoomOccupied', start: other.start, end: other.end });
			expect(yield* refused({ roomId: third })).toMatchObject({
				_tag: 'ReferenceRefused',
				chosen: [{ field: 'roomId', id: third }]
			});
			expect(yield* refused({ roomId: to, code: other.code })).toMatchObject({ _tag: 'CodeTaken' });
			expect(yield* client.BookingRecord({ bookingId })).toMatchObject({ roomId: from, revision });
			expect(yield* isFree(client, from)).toBe('RoomOccupied');
			expect(yield* isFree(client, to)).toBe(true);
		})
	));

test('a booking comes back to its first room', () =>
	run(
		Effect.gen(function* () {
			const { client } = yield* startDemo(few);
			yield* editIn(client, from, revision, { roomId: to });
			yield* editIn(client, to, revision + 1, { roomId: from });
			yield* client.CancelBooking({ bookingId, roomId: from });
			const record = yield* client.BookingRecord({ bookingId });
			expect(record).toMatchObject({ roomId: from, status: 'canceled', revision: revision + 3 });
			expect(record?.history).toHaveLength(5);
			expect(yield* isFree(client, from)).toBe(true);
			expect(yield* isFree(client, to)).toBe(true);
		})
	));

test('an action at the old room names the new one and changes nothing', () =>
	run(
		Effect.gen(function* () {
			const { client, clientOf } = yield* startDemo(few);
			yield* editIn(yield* clientOf('4'), from, revision, { roomId: to });
			const moved = { _tag: 'BookingMoved', roomId: to, by: personNamed('4') };
			for (const send of [client.CancelBooking, client.ConfirmBooking, client.RemoveBooking])
				expect(yield* Effect.flip(send({ bookingId, roomId: from }))).toMatchObject(moved);
			expect(yield* Effect.flip(editIn(client, from, revision, { reason: 'Later' }))).toMatchObject(
				moved
			);
			expect(yield* client.BookingRecord({ bookingId })).toMatchObject({
				status: 'confirmed',
				revision: revision + 1
			});
		})
	));

const LATER = { start: start + HOUR, end: end + HOUR };

test.each([
	['room', 'room', { roomId: to }, { roomId: third }],
	['room', 'time', { roomId: to }, LATER],
	['time', 'room', LATER, { roomId: to }]
] as const)('a new %s and a new %s of two people are a conflict', (_, __, first, second) =>
	run(
		Effect.gen(function* () {
			const { client, clientOf } = yield* startDemo(few);
			yield* editIn(yield* clientOf('4'), from, revision, first);
			const field = 'roomId' in first ? 'room' : 'period';
			expect(yield* Effect.flip(editIn(client, from, revision, second))).toMatchObject({
				_tag: 'ChangedMeanwhile',
				booking: first,
				changes: [{ field, by: personNamed('4') }]
			});
		})
	)
);

test('the new room knows who changed what before the booking came', () =>
	run(
		Effect.gen(function* () {
			const { client, clientOf } = yield* startDemo(few);
			yield* editIn(yield* clientOf('4'), from, revision, { code: 'EVENT-1' });
			yield* editIn(client, from, revision + 1, { roomId: to });
			const late = (changes: Changes) => editIn(client, to, revision, changes);
			expect(yield* Effect.flip(late({ code: 'EVENT-2' }))).toMatchObject({
				_tag: 'ChangedMeanwhile',
				changes: [{ field: 'code', by: personNamed('4') }]
			});
			const { reply } = yield* late({ reason: 'Later' });
			expect(reply.booking).toMatchObject({ roomId: to, code: 'EVENT-1', reason: 'Later' });
		})
	));

type Entry = BookingDetails['history'][number];

test('events of the old room that come last change nothing', () => {
	const at = Date.UTC(2027, 0, 4);
	const by = { id: '1', name: 'Ada' };
	const as = (roomId: string, revision: number): Booking => ({
		...target,
		roomId,
		revision,
		status: 'requested'
	});
	const story = Story.make(Demo, {
		layer: DemoHandlers.pipe(
			Layer.provide(Layer.mergeAll(Tables.layer, BookingIndexGate.layer, FilesLive)),
			Layer.provide([RecordStore.layerMemory, MemorySecrets])
		)
	});
	const entry = (event: Entry['event'], changes: Entry['changes'] = []): Entry => ({
		person: by.name,
		message: null,
		changes,
		at,
		event
	});
	const history = [
		entry('changed', [{ field: 'roomId', before: roomNamed(from), after: roomNamed(to) }]),
		entry('requested')
	];
	const late = (
		events: readonly BookingRemoved[],
		left: readonly object[],
		known: { readonly booking: Booking; readonly removed: boolean },
		history: readonly Entry[]
	) =>
		story(
			Story.clock(new Date(at).toISOString()),
			...set.rooms
				.filter(({ id }) => id === from || id === to)
				.map((room) => Story.given(RoomRecord.ref(room.id), new RoomAdded({ room, by }))),
			Story.given(
				RoomCalendar.ref(to),
				new BookingArrived({ booking: as(to, 2), by, statusSet: { by: by.name, at }, changes: [] }),
				...events
			),
			Story.given(
				RoomCalendar.ref(from),
				new BookingSubmitted({ booking: as(from, 1), by }),
				new BookingChanged({ booking: as(to, 2), by })
			),
			Story.provide(CurrentPerson, { id: '1', name: '', role: 'office', teamIds: [] }),
			Story.view(BookingDetail, bookingId, known),
			Story.query(BookingList, everything, left, { take: 25 }),
			Story.query(BookingRecord, { bookingId }, { roomId: to, removed: known.removed, history })
		);
	const removed = as(to, 3);
	return Effect.runPromise(
		Effect.all([
			late([], [{ id: bookingId, roomId: to }], { booking: as(to, 2), removed: false }, history),
			late(
				[new BookingRemoved({ booking: removed, by })],
				[],
				{ booking: removed, removed: true },
				[entry('removed'), ...history]
			)
		])
	);
});

const input = (label: string) => HtmlLocator.label(label);
const alert = HtmlLocator.role('alert');
const picker = HtmlLocator.role('combobox', { name: 'Room' });
const formAt = `/bookings/${bookingId}/edit`;

type Session = Effect.Success<ReturnType<typeof visit>>;

const chooseRoom = Effect.fn(function* (session: Session, id: string) {
	yield* session.click(picker);
	yield* session.click(HtmlLocator.role('option', { name: roomNamed(id) }));
});

const twoForms = Effect.fn(function* (url: string) {
	const a = yield* visit(url, { person: '4', url: formAt });
	const b = yield* visit(url, { person: '5', url: formAt });
	yield* a.answered;
	yield* b.answered;
	return { a, b };
});

const save = Effect.fn(function* (session: Session) {
	yield* session.click(button('Save'));
	yield* session.answered;
});

test('the list shows the new room at once, also while its projection waits', () =>
	run(
		Effect.gen(function* () {
			const { url, bookingIndex, nextRead } = yield* startDemo(few);
			const session = yield* visit(url, { person: '4' });
			yield* session.pick(bookingId, 'Edit');
			yield* session.answered;
			yield* session.expect(picker).toHaveText(roomNamed(from));
			yield* chooseRoom(session, to);
			yield* session.expect(Locator.text(`Was ${roomNamed(from)}`)).toExist();
			yield* Latch.close(bookingIndex);
			const before = session.root.frames().length;
			const read = yield* nextRead('BookingPage');
			yield* session.click(button('Save'));
			yield* session.until(read.waitsOrAnswered);
			yield* session.expect(surface).toBeAbsent();
			expect(session.rowOf(bookingId)).toContain(roomNamed(to));
			yield* Latch.open(bookingIndex);
			yield* session.answered;
			expect(session.rowOf(bookingId)).toContain(roomNamed(to));
			const names = new RegExp(`${roomNamed(from)}|${roomNamed(to)}`);
			const rooms = session.root
				.frames()
				.slice(before - 1)
				.map((frame) => names.exec(frame.slice(frame.indexOf(target.code)))?.[0]);
			expect(rooms.filter((name, index) => name !== rooms[index - 1])).toEqual(
				[from, to].map(roomNamed)
			);
		})
	));

test('a new room and a new reason of two people both stay', () =>
	run(
		Effect.gen(function* () {
			const { url, client } = yield* startDemo(few);
			const { a, b } = yield* twoForms(url);
			yield* chooseRoom(a, to);
			yield* b.type(input('Reason (optional)'), 'Pitch rehearsal');
			yield* save(a);
			yield* save(b);
			yield* b.expect(surface).toBeAbsent();
			const record = yield* client.BookingRecord({ bookingId });
			expect(record).toMatchObject({ roomId: to, reason: 'Pitch rehearsal' });
			expect(record?.history).toHaveLength(4);
			expect(yield* client.BookingCount(everything)).toBe(8);
		})
	));

test('a new room of one person stops the new time of another until they choose', () =>
	run(
		Effect.gen(function* () {
			const { url, client } = yield* startDemo(few);
			const { a, b } = yield* twoForms(url);
			yield* chooseRoom(a, to);
			yield* b.type(input('End'), toInput(end + HOUR));
			yield* save(a);
			yield* save(b);
			yield* b
				.expect(alert)
				.toHaveText(`${personNamed('4')} changed the room to ${roomNamed(to)} while you typed.`);
			yield* b.expect(picker).toHaveText(roomNamed(from));
			yield* b.click(button(`Use ${roomNamed(to)} for room`));
			yield* b.expect(picker).toHaveText(roomNamed(to));
			yield* save(b);
			yield* b.expect(surface).toBeAbsent();
			expect(yield* client.BookingRecord({ bookingId })).toMatchObject({
				roomId: to,
				end: end + HOUR
			});
		})
	));

test('a dialog that is open while the booking moves names the new room', () =>
	run(
		Effect.gen(function* () {
			const { url, client, clientOf } = yield* startDemo(few);
			const session = yield* visit(url);
			yield* session.pick(bookingId, 'Cancel booking');
			yield* session.answered;
			yield* editIn(yield* clientOf('4'), from, revision, { roomId: to });
			yield* session.click(Locator.inside(surface, button('Cancel booking')));
			yield* session.answered;
			yield* session
				.expect(alert)
				.toHaveText(new RegExp(`${personNamed('4')} moved it to ${roomNamed(to)}\\.`));
			expect(yield* client.BookingRecord({ bookingId })).toMatchObject({ status: 'confirmed' });
		})
	));
