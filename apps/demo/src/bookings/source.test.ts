import * as Effect from 'effect/Effect';
import * as Fiber from 'effect/Fiber';
import * as FetchHttpClient from 'effect/http/FetchHttpClient';
import * as Latch from 'effect/Latch';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import type * as Scope from 'effect/Scope';
import * as Stream from 'effect/Stream';
import { expect, test } from 'vitest';
import { actAs, tokenOf } from '../acting.ts';
import type { Booking } from '../booking.ts';
import { DemoApi } from '../demo.ts';
import { generateFixtures, type TeamBooking } from '../fixtures.ts';
import { startDemo } from '../testing/server.ts';
import { Cancel, Confirm, Create, Decline, Edit, Remove } from './Bookings.ts';
import { bookings, BookingSource } from './reads.ts';

const HOUR = 3_600_000;
const { set } = Effect.runSync(generateFixtures(Date.UTC(2027, 0, 4, 12), 1000));
const few = { ...set, bookings: set.bookings.slice(0, 8), quotes: [] };
const some = { ...set, bookings: set.bookings.slice(0, 200), quotes: [] };

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

const sourceFor = Effect.fn(function* (url: string, person: string) {
	const context = yield* Layer.build(
		BookingSource.pipe(
			Layer.provide(DemoApi.layerClientHttp(url)),
			Layer.provide([FetchHttpClient.layer, actAs(person)])
		)
	);
	return yield* Effect.provide(bookings.Source, context);
});

const everything = { search: '', filters: {} } as const;
const listing = { ...everything, sort: { by: 'start', descending: false }, take: 25 } as const;
const idsOf = ({
	entries
}: {
	readonly entries: ReadonlyArray<{ readonly record: { readonly id: string } }>;
}) => entries.map(({ record }) => record.id);
const once = (commandId: string) => ({ commandId });
const target = few.bookings.find(({ status }) => status === 'requested') as TeamBooking;
const place = { bookingId: target.id, roomId: target.roomId };
const nameOf = (records: ReadonlyArray<{ id: string; name: string }>, wanted: string) =>
	records.find(({ id }) => id === wanted)?.name;

test('a source reads pages, totals, one record and the choices of a field', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(some);
			const source = yield* sourceFor(url, '1');
			const first = yield* source.list(listing, null);
			expect(idsOf(first)).toEqual(set.bookings.slice(0, 25).map(({ id }) => id));
			expect(first.previous).toBeNull();
			const second = yield* source.list(listing, first.next);
			expect(idsOf(second)).toEqual(set.bookings.slice(25, 50).map(({ id }) => id));

			const listAt = source.listAt ?? (() => Effect.die('no page at a position'));
			const there = yield* listAt(listing, 40);
			expect(idsOf(there)).toEqual(set.bookings.slice(40, 65).map(({ id }) => id));
			const above = yield* listAt(listing, { before: there.before ?? '' });
			expect(idsOf(above)).toEqual(set.bookings.slice(15, 40).map(({ id }) => id));

			const confirmed = { ...listing, filters: { status: ['confirmed'] } } as const;
			expect(yield* source.total(confirmed)).toBe(100);
			const last = yield* source.lastPage(confirmed);
			expect(idsOf(yield* source.list(confirmed, last))).toHaveLength(25);

			const found = Option.getOrThrow(yield* source.get(target.id));
			expect(found.record).toEqual(target);
			expect(found.labels).toEqual({
				roomId: nameOf(set.rooms, target.roomId),
				personId: nameOf(set.persons, target.personId),
				teamId: nameOf(set.teams, target.teamId)
			});
			expect(found.history.map(({ title }) => title)).toEqual(['Requested']);
			expect(yield* source.get('nowhere')).toEqual(Option.none());

			const teams = yield* source.choices('teamId', { search: '', values: { personId: '2' } });
			expect(teams.entries.map(({ id }) => id)).toEqual(['2', '3', '4']);
			const rooms = yield* source.choices('roomId', { search: 'amber', values: {} });
			expect(rooms.entries).toHaveLength(4);
		})
	));

test('a source sends every command, and its next read holds the change', () =>
	run(
		Effect.gen(function* () {
			const { url, bookingIndex, nextRead } = yield* startDemo(few);
			const source = yield* sourceFor(url, '1');
			const start = target.end + HOUR;
			const { roomId, personId, teamId } = target;
			const created = yield* source.run(
				Create,
				{
					bookingId: 'new',
					roomId,
					personId,
					teamId,
					start,
					end: start + HOUR,
					code: 'NEW-1',
					reason: ''
				},
				once('a')
			);
			expect(created.reply.booking?.code).toBe('NEW-1');

			yield* Latch.close(bookingIndex);
			yield* source.run(Confirm, place, once('b'));
			const read = yield* nextRead('BookingPage');
			const waiting = yield* Effect.forkScoped(source.list(listing, null));
			yield* read.waitsOrAnswered;
			yield* Latch.open(bookingIndex);
			const { entries } = yield* Fiber.join(waiting);
			const shown = entries.find(({ record }) => record.id === target.id);
			expect(shown?.record.status).toBe('confirmed');
			expect(shown?.available).toMatchObject({
				Confirm: { _tag: 'Absent' },
				Cancel: { _tag: 'Open' }
			});

			const created2 = { bookingId: 'new', roomId };
			yield* source.run(
				Edit,
				{ ...created2, revision: 1, changes: { reason: 'Later' } },
				once('c')
			);
			yield* source.run(Decline, { ...created2, message: 'Closed' }, once('d'));
			yield* source.run(Cancel, place, once('e'));
			yield* source.run(Remove, place, once('f'));
			expect(yield* source.total(everything)).toBe(8);
			const removed = Option.getOrThrow(yield* source.get(target.id));
			expect([removed.removed, removed.history[0]?.title]).toEqual([true, 'Removed']);
		})
	));

test('a failure says whether the cursor, the rule, the right or the connection is behind it', () =>
	run(
		Effect.gen(function* () {
			const { url, cut, endSessionsOf } = yield* startDemo(few);
			const office = yield* sourceFor(url, '1');
			const member = yield* sourceFor(url, '6');
			expect(yield* Effect.flip(office.list(listing, 'zzz'))).toEqual({ _tag: 'CursorRefused' });
			expect(yield* Effect.flip(office.run(Cancel, place, once('a')))).toMatchObject({
				_tag: 'Rejected',
				rejection: { _tag: 'StatusRefused', status: 'requested' }
			});
			const { roomId, personId, teamId, start, end, code, reason } = target;
			const input = { bookingId: 'new', roomId, personId, teamId, start, end, code, reason };
			expect(yield* Effect.flip(member.run(Create, input, once('b')))).toMatchObject({
				_tag: 'Denied',
				rights: ['Demo/MayCreate'],
				error: { _tag: 'NotAllowed' }
			});

			yield* endSessionsOf('6');
			const ended = { _tag: 'Denied', error: { _tag: 'SessionEnded' } };
			expect(yield* Effect.flip(member.total(everything))).toMatchObject({
				...ended,
				rights: ['Demo/ActingPerson']
			});
			expect(yield* Effect.flip(member.run(Create, input, once('c')))).toMatchObject({
				...ended,
				rights: ['Demo/ActingPerson']
			});

			yield* cut;
			expect(yield* Effect.flip(office.total(everything))).toEqual({ _tag: 'Unknown' });
			expect(yield* Effect.flip(office.run(Confirm, place, once('d')))).toEqual({
				_tag: 'Unknown'
			});
		})
	));

test('a watched record follows the changes of another session until it is removed', () =>
	run(
		Effect.gen(function* () {
			const { url, client } = yield* startDemo(few);
			const source = yield* sourceFor(url, '1');
			const opened = yield* Latch.make();
			const states = yield* (source.watch?.(target.id) ?? Stream.empty).pipe(
				Stream.tap(() => Latch.open(opened)),
				Stream.map(Option.getOrThrow),
				Stream.map(({ record, removed }) => (removed ? 'removed' : record.status)),
				Stream.takeUntil((state) => state === 'removed'),
				Stream.runCollect,
				Effect.forkScoped
			);
			yield* Latch.await(opened);
			yield* client.ConfirmBooking(place);
			yield* client.RemoveBooking(place);
			const seen = yield* Fiber.join(states);
			expect(seen[0]).toBe('requested');
			expect(seen.at(-1)).toBe('removed');
		})
	));

test('a member reads only their own bookings on every way, and may change no other', () =>
	run(
		Effect.gen(function* () {
			const { url, clientOf } = yield* startDemo(some);
			const own = some.bookings.filter(({ personId }) => personId === '6');
			const foreign = some.bookings.find(
				({ personId, status }) => personId === '9' && status === 'confirmed'
			) as Booking;
			const source = yield* sourceFor(url, '6');
			const page = yield* source.list(listing, null);
			expect(idsOf(page)).toEqual(own.map(({ id }) => id));
			expect(yield* source.total(everything)).toBe(own.length);
			expect(yield* source.lastPage(listing)).toBeNull();
			expect(yield* source.get(foreign.id)).toEqual(Option.none());
			const persons = yield* source.choices('personId', { search: '', values: {} });
			expect(persons.entries.map(({ id }) => id)).toEqual(['6']);

			const member = yield* clientOf('6');
			const foreignPlace = { bookingId: foreign.id, roomId: foreign.roomId };
			expect(yield* Effect.flip(member.CancelBooking(foreignPlace))).toMatchObject({
				_tag: 'BookingMissing',
				removed: null
			});
			const edit = { ...foreignPlace, revision: 1, changes: { reason: 'Mine now' } };
			expect(yield* Effect.flip(member.ChangeBooking(edit))).toMatchObject({
				_tag: 'BookingMissing'
			});
			expect((yield* Effect.flip(member.BookingDetail.get(foreign.id)))._tag).toBe('BookingHidden');
			expect((yield* Effect.flip(member.BookingDetail.list(foreign.id)))._tag).toBe(
				'BookingHidden'
			);
			const mine = own[0] as Booking;
			const handOver = {
				bookingId: mine.id,
				roomId: mine.roomId,
				revision: 1,
				changes: { personId: '9' }
			};
			expect((yield* Effect.flip(member.ChangeBooking(handOver)))._tag).toBe('PersonRefused');
			expect(yield* source.total(everything)).toBe(own.length);
			const ownDetail = yield* member.BookingDetail.get(mine.id);
			expect(ownDetail?.booking.id).toBe(mine.id);
			const events = Stream.runHead(member.BookingDetail.events(mine.id));
			expect(yield* Effect.flip(events)).toMatchObject({ _tag: 'BookingHidden' });
			expect(tokenOf('6', 'x')).not.toBe(tokenOf('9', 'x'));
		})
	));

test('the server says per person which actions are absent, and gives no reason', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const office = yield* sourceFor(url, '1');
			const member = yield* sourceFor(url, '6');
			expect(yield* office.available).toEqual({ Create: { _tag: 'Open' } });
			expect(yield* member.available).toEqual({ Create: { _tag: 'Absent' } });
			const { entries } = yield* office.list(listing, null);
			const offered = entries.find(({ record }) => record.id === target.id)?.available;
			expect(offered).toEqual({
				Edit: { _tag: 'Open' },
				Confirm: { _tag: 'Open' },
				Decline: { _tag: 'Open' },
				Finish: { _tag: 'Absent' },
				Repeat: { _tag: 'Open' },
				Resend: { _tag: 'Absent' },
				Cancel: { _tag: 'Absent' },
				Remove: { _tag: 'Open' }
			});
		})
	));

test('a new owner reads no value and no message from the time before the booking was theirs', () =>
	run(
		Effect.gen(function* () {
			const { url, client, clientOf } = yield* startDemo(few);
			const change = (revision: number, changes: { reason?: string; personId?: string }) =>
				client.ChangeBooking({ ...place, revision, changes });
			const before = target.personId === '9' ? '8' : '9';
			yield* change(1, { personId: before, reason: 'Talk about the raise' });
			yield* client.DeclineBooking({ ...place, message: 'Not with this raise' });
			const { record } = Option.getOrThrow(yield* (yield* sourceFor(url, '1')).get(target.id));
			const { revision } = record as Booking;
			yield* change(revision, { personId: '6', reason: 'Handed over' });
			const atLeast = yield* change(revision + 1, { reason: 'Mine now' });
			const member = yield* clientOf('6');
			yield* member.BookingDetail.get(target.id, { atLeast });

			const historyFor = (person: string) =>
				Effect.map(
					Effect.flatMap(sourceFor(url, person), (source) => source.get(target.id)),
					(found) => Option.getOrThrow(found).history
				);
			const reason = { field: 'reason', before: 'Handed over', after: 'Mine now' };
			const own = yield* historyFor('6');
			expect(own.map(({ title, message, changes }) => [title, message, changes])).toEqual([
				[null, null, [reason]],
				[null, null, []],
				['Declined', null, []],
				[null, null, []],
				['Requested', null, []]
			]);
			expect(own.map(({ person }) => person)).toEqual(
				(yield* historyFor('1')).map(({ person }) => person)
			);
			expect(JSON.stringify(yield* historyFor('1'))).toMatch(/about the raise.*with this raise/i);
			expect((yield* Effect.flip(member.BookingDetail.list(target.id)))._tag).toBe('BookingHidden');
		})
	));
