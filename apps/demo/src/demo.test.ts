import { Story } from '@alchemy.run/domain/Story';
import * as Effect from 'effect/Effect';
import * as Fiber from 'effect/Fiber';
import * as Latch from 'effect/Latch';
import * as FetchHttpClient from 'effect/http/FetchHttpClient';
import * as Layer from 'effect/Layer';
import * as RpcMiddleware from 'effect/rpc/RpcMiddleware';
import type * as Scope from 'effect/Scope';
import * as Stream from 'effect/Stream';
import { expect, test } from 'vitest';
import { RecordStore } from '#repo/source-domain';
import { actAs, ActingPerson, CurrentPerson } from './acting.ts';
import { RoomCalendar, type Booking } from './booking.ts';
import { bookingHistory, Demo, DemoApi, DemoHandlers } from './demo.ts';
import { FilesLive } from './files.ts';
import { generateFixtures, threeBookings } from './fixtures.ts';
import { Checklists } from './checklists/Checklists.ts';
import { BookingList } from './queries.ts';
import { Records } from './records.ts';
import { BookingIndexGate, Tables } from './tables.ts';
import { MemorySecrets } from './vault.ts';
import { startDemo } from './testing/server.ts';

const { set, manifest } = Effect.runSync(generateFixtures(Date.UTC(2027, 0, 4, 12), 1000));
const three = threeBookings(set);
const inRoom = (id: string) => ({
	...set,
	bookings: set.bookings.filter((booking) => booking.roomId === id)
});
const FULL_SET_TIMEOUT = 30_000;
const bookingOf = (id: string) => set.bookings.find((booking) => booking.id === id) as Booking;

const everything = {
	search: '',
	sortBy: 'start',
	descending: false
} as const;
const idsOf = ({ entries }: { readonly entries: ReadonlyArray<{ readonly id: string }> }) =>
	entries.map(({ id }) => id);
const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

const { roomId, personId, teamIds, start, end } = manifest.B7;
const submission = {
	bookingId: 'new-booking',
	roomId,
	personId,
	teamId: teamIds[0] ?? '',
	reason: 'Quarterly review',
	code: '',
	start,
	end
};

test('a model whose resources run nothing on many has these names beside its own', () => {
	const { aggregates, decisions, queries, policies, sagas, rewrites, compactions } =
		Records.all(Checklists);
	const names = [
		...aggregates.map(({ aggregateName }) => aggregateName),
		...decisions.map(({ decisionName }) => decisionName),
		...queries.map(({ queryName }) => queryName),
		...policies.map(({ policyName }) => policyName),
		...sagas.map(({ sagaName }) => sagaName),
		...rewrites.map(({ rewriteName }) => rewriteName),
		...compactions.map(({ compactionName }) => compactionName)
	];
	expect(names.filter((name) => !name.includes('Checklist'))).toEqual([
		'PilasterRun',
		'PilasterDesk',
		'PilasterNoticeMarks',
		'PilasterImports',
		'PilasterImportPart',
		'PilasterTeam',
		'PilasterTaken',
		'PilasterImportRows',
		'PilasterShareViews',
		'PilasterRunAnswer',
		'PilasterResult',
		'PilasterImportCheck',
		'PilasterImportLeft',
		'PilasterPulse',
		'PilasterSearch',
		'PilasterLinkPast',
		'PilasterRunBegins',
		'PilasterTidyDesk',
		'PilasterTidyTeam',
		'PilasterRunWork',
		'PilasterOldNotices',
		'PilasterForgetRun',
		'PilasterEmptyPart',
		'PilasterForgetDesk',
		'PilasterForgetNoticeMarks',
		'PilasterKeepDesk',
		'PilasterKeepNoticeMarks',
		'PilasterKeepTeam'
	]);
	expect(names.filter((name) => name.endsWith('OnMany'))).toEqual([]);
});

test('a story reads page 6 of the bookings', { timeout: FULL_SET_TIMEOUT }, () => {
	const story = Story.make(Demo, {
		layer: DemoHandlers.pipe(
			Layer.provide(Layer.mergeAll(Tables.layer, BookingIndexGate.layer, FilesLive)),
			Layer.provide([RecordStore.layerMemory, MemorySecrets])
		)
	});
	const lastOfPage5 = bookingOf(manifest.B2.pages[3]?.at(-1) ?? '');

	return Effect.runPromise(
		story(
			...[...bookingHistory(set)].map(([room, events]) =>
				Story.given(RoomCalendar.ref(room), ...events.map(({ event }) => event))
			),
			Story.provide(CurrentPerson, { id: '1', name: '', role: 'office', teamIds: [] }),
			Story.query(BookingList, everything, manifest.B2.pages[4]?.map((id) => ({ id })) ?? [], {
				take: 25,
				after: `${lastOfPage5.start}:${lastOfPage5.id}`
			})
		)
	);
});

test(
	'the list pages, searches, filters, sorts and counts over HTTP',
	{ timeout: FULL_SET_TIMEOUT },
	() =>
		run(
			Effect.gen(function* () {
				const { client } = yield* startDemo(set);
				const pages = yield* client.BookingList.pages(everything, { take: 25 }).pipe(
					Stream.runCollect
				);
				expect(pages.map(idsOf).slice(0, 6)).toEqual([
					manifest.B1.bookingIds,
					...manifest.B2.pages
				]);
				expect(pages.flatMap(idsOf)).toHaveLength(1000);
				expect(yield* client.BookingCount(everything)).toBe(1000);

				const term = { ...everything, search: ` ${manifest.B3.term.toUpperCase()} ` };
				expect(idsOf(yield* client.BookingList(term))).toEqual(manifest.B3.bookingIds);
				expect(yield* client.BookingCount(term)).toBe(3);

				const [booking] = set.bookings as [(typeof set.bookings)[number]];
				const nameOf = (records: ReadonlyArray<{ id: string; name: string }>, id: string) =>
					records.find((record) => record.id === id)?.name ?? '';
				const person = nameOf(set.persons, booking.personId);
				const named = yield* client.BookingCount({ ...everything, search: person });
				expect(named).toBeGreaterThan(0);
				const turned = person.split(' ').toReversed().join(' ');
				expect(yield* client.BookingCount({ ...everything, search: turned })).toBe(named);
				const words = { ...everything, search: `${turned} ${nameOf(set.rooms, booking.roomId)}` };
				const among = yield* client.BookingList(words, { take: 100 });
				expect(idsOf(among)).toContain(booking.id);
				expect(among.entries.length).toBeLessThan(named);

				const latest = yield* client.BookingList({ ...everything, descending: true });
				expect(idsOf(latest)[0]).toBe(manifest.B4.bookingId);
				const byEnd = yield* client.BookingList({ ...everything, sortBy: 'end' });
				expect(idsOf(byEnd)).toEqual(
					set.bookings
						.toSorted((a, b) => a.end - b.end || (a.id < b.id ? -1 : 1))
						.slice(0, 25)
						.map(({ id }) => id)
				);

				const confirmed = { ...everything, status: ['confirmed'] } as const;
				expect(idsOf(yield* client.BookingList(confirmed))).toEqual(manifest.B8.bookingIds);

				const refused = yield* client.BookingList(everything, { after: 'x' }).pipe(Effect.flip);
				expect(refused._tag).toBe('CursorRefused');
			})
		)
);

test(
	'the last page holds the remainder, or a full page when the size divides the count',
	{ timeout: FULL_SET_TIMEOUT },
	() =>
		run(
			Effect.gen(function* () {
				const { client } = yield* startDemo(set);
				const lastPage = Effect.fn(function* (filter: object) {
					const listing = { ...everything, ...filter };
					const after = yield* client.BookingLastPage({ ...listing, take: 25 });
					const page = yield* client.BookingList(listing, {
						take: 25,
						...(after ? { after } : {})
					});
					const total = yield* client.BookingCount(listing);
					return { after, total, size: page.entries.length, next: page.cursor };
				});

				expect(yield* lastPage({ search: 'amber studio' })).toMatchObject({
					total: 29,
					size: 4,
					next: null
				});
				expect(yield* lastPage({ status: ['confirmed'], descending: true })).toMatchObject({
					total: 500,
					size: 25,
					next: null
				});
				expect(yield* lastPage({ search: manifest.B3.term })).toEqual({
					after: null,
					total: 3,
					size: 3,
					next: null
				});
			})
		)
);

test('a page names the pages on both sides', () =>
	run(
		Effect.gen(function* () {
			const { client } = yield* startDemo({ ...set, bookings: set.bookings.slice(0, 75) });
			const read = (after: string | null) => client.BookingPage({ ...everything, after, take: 25 });
			const first = yield* read(null);
			const second = yield* read(first.next);
			const third = yield* read(second.next);

			expect(third).toMatchObject({ previous: first.next, next: null });
			expect(third.entries).toHaveLength(25);
			expect([first.previous, second.previous]).toEqual([null, null]);
		})
	));

test('a cut connection fails the read and a restored one answers it', () =>
	run(
		Effect.gen(function* () {
			const { client, cut, restore } = yield* startDemo(three);
			const read = client.BookingList(everything);
			expect(idsOf(yield* read)).toEqual(['1', '2', '3']);

			yield* cut;
			expect((yield* Effect.flip(read))._tag).toBe('RpcClientError');

			yield* restore;
			expect(idsOf(yield* read)).toEqual(['1', '2', '3']);
		})
	));

test('a booking is refused while another one holds the room', () =>
	run(
		Effect.gen(function* () {
			const { client } = yield* startDemo(inRoom(roomId));
			const submit = (overrides: object) =>
				client.SubmitBooking({ ...submission, ...overrides }).pipe(Effect.result);
			const occupied = { failure: { _tag: 'RoomOccupied', start, end } };

			expect(yield* submit({ start: start + 60_000, end: end + 60_000 })).toMatchObject(occupied);
			expect(yield* submit({ end: start })).toMatchObject({
				failure: { _tag: 'EndNotAfterStart' }
			});
			expect(yield* submit({ start: end, end: end + 60_000 })).toMatchObject({
				_tag: 'Success'
			});
			expect(yield* submit({ bookingId: 'late', start: end, end: end + 1 })).toMatchObject({
				failure: { _tag: 'RoomOccupied', start: end }
			});

			const occupant = set.bookings.find((booking) => booking.start === start) as Booking;
			yield* client.CancelBooking({ bookingId: occupant.id, roomId });
			expect(yield* submit({ bookingId: 'freed' })).toMatchObject({ _tag: 'Success' });
		})
	));

test('a booking is refused for a closed room and for one that does not exist', () =>
	run(
		Effect.gen(function* () {
			const { client } = yield* startDemo(inRoom(roomId));
			const { id: quiet } = set.rooms.find(({ icom }) => !icom) as (typeof set.rooms)[number];
			yield* client.CloseRoom({ roomId: quiet });
			for (const id of [quiet, 'nowhere'])
				expect({
					...(yield* Effect.flip(client.SubmitBooking({ ...submission, roomId: id })))
				}).toEqual({ _tag: 'ReferenceRefused', chosen: [{ field: 'roomId', id }] });
		})
	));

test('a booking moves to free time and stays put when the time is taken', () =>
	run(
		Effect.gen(function* () {
			const { client } = yield* startDemo(inRoom(bookingOf(manifest.B6.bookingId).roomId));
			const { id, revision, ...booking } = bookingOf(manifest.B6.bookingId);
			const change = (
				revision: number,
				changes: { readonly start?: number; readonly end: number }
			) => client.ChangeBooking({ bookingId: id, roomId: booking.roomId, revision, changes });
			const next = set.bookings.find(
				(other) => other.roomId === booking.roomId && other.start > booking.start
			) as Booking;

			const { commits: atLeast } = yield* change(revision, { end: manifest.B6.end });
			expect(yield* client.BookingDetail.get(id, { atLeast })).toMatchObject({
				booking: { end: manifest.B6.end, status: 'confirmed' }
			});
			const refused = yield* Effect.flip(
				change(revision + 1, { start: next.start, end: next.end })
			);
			expect(refused).toMatchObject({ _tag: 'RoomOccupied', start: next.start });
			const list = yield* client.BookingList(everything, { atLeast });
			expect(list.entries.find((row) => row.id === id)?.end).toBe(manifest.B6.end);
		})
	));

test('an empty code gets the next free one, and a taken code is refused', () =>
	run(
		Effect.gen(function* () {
			const { client } = yield* startDemo(three);
			const book = (bookingId: string, code: string) =>
				client.SubmitBooking({ ...submission, bookingId, code, roomId: bookingId });
			const codeOf = (bookingId: string, code = '') =>
				Effect.map(book(bookingId, code), ({ reply }) => reply.booking?.code);

			expect((yield* Effect.flip(book('9', 'BK-2')))._tag).toBe('CodeTaken');
			expect(yield* codeOf('9', 'BK-5')).toBe('BK-5');
			expect((yield* Effect.flip(book('13', 'BK-5')))._tag).toBe('CodeTaken');
			expect(yield* codeOf('10')).toBe('BK-4');
			expect(yield* codeOf('11')).toBe('BK-6');
			expect(yield* codeOf('12', 'EVENT-7')).toBe('EVENT-7');
			expect((yield* Effect.flip(book('13', 'EVENT-7')))._tag).toBe('CodeTaken');
		})
	));

test('a booking gets a code back that it had before, and no other booking gets it', () =>
	run(
		Effect.gen(function* () {
			const { client } = yield* startDemo(three);
			yield* client.SubmitBooking({ ...submission, bookingId: 'a', roomId: '9' });
			yield* client.SubmitBooking({ ...submission, bookingId: 'b', roomId: '10' });
			const change = (bookingId: string, roomId: string, revision: number, code: string) =>
				client.ChangeBooking({ bookingId, roomId, revision, changes: { code } });

			yield* change('a', '9', 1, 'EVENT-7');
			const back = yield* change('a', '9', 2, 'BK-4');
			expect(back.reply.booking).toMatchObject({ code: 'BK-4', revision: 3 });
			for (const code of ['BK-4', 'EVENT-7'])
				expect((yield* Effect.flip(change('b', '10', 1, code)))._tag).toBe('CodeTaken');
			const next = yield* change('b', '10', 1, '');
			expect(next.reply.booking?.code).toBe('BK-6');
		})
	));

test('the typed code of a loaded booking stays with that booking', () =>
	run(
		Effect.gen(function* () {
			const [first, ...others] = three.bookings as [Booking, ...Booking[]];
			const typed = { ...first, code: 'EVENT-7' };
			const { client } = yield* startDemo({ ...three, bookings: [typed, ...others] });
			const taken = { ...submission, roomId: '9', code: typed.code };
			expect((yield* Effect.flip(client.SubmitBooking(taken)))._tag).toBe('CodeTaken');

			const change = (revision: number, code: string) =>
				client.ChangeBooking({
					bookingId: first.id,
					roomId: first.roomId,
					revision,
					changes: { code }
				});
			yield* change(first.revision, 'EVENT-8');
			const back = yield* change(first.revision + 1, typed.code);
			expect(back.reply.booking?.code).toBe(typed.code);
		})
	));

test('a booking with an id that exists is refused, in every room and also after its removal', () =>
	run(
		Effect.gen(function* () {
			const { client } = yield* startDemo(three);
			const [known] = three.bookings as [Booking];
			const again = { ...submission, bookingId: known.id };
			const inPlace = { ...again, roomId: known.roomId };
			expect((yield* Effect.flip(client.SubmitBooking(again)))._tag).toBe('BookingExists');
			expect((yield* Effect.flip(client.SubmitBooking(inPlace)))._tag).toBe('BookingExists');
			yield* client.RemoveBooking({ bookingId: known.id, roomId: known.roomId });
			expect((yield* Effect.flip(client.SubmitBooking(inPlace)))._tag).toBe('BookingExists');
		})
	));

test('a status change is refused once another session has made it', () =>
	run(
		Effect.gen(function* () {
			const { client } = yield* startDemo(inRoom(roomId));
			const requested = inRoom(roomId).bookings.filter(({ status }) => status === 'requested');
			const [first, second] = requested.map((booking) => ({
				bookingId: booking.id,
				roomId: booking.roomId
			}));
			if (!first || !second) throw new Error('the set holds no two requested bookings');

			const confirmed = yield* client.ConfirmBooking(first);
			expect(
				yield* client.BookingDetail.get(first.bookingId, { atLeast: confirmed })
			).toMatchObject({ booking: { status: 'confirmed' } });
			expect(yield* Effect.flip(client.ConfirmBooking(first))).toMatchObject({
				_tag: 'StatusRefused',
				status: 'confirmed'
			});

			yield* client.DeclineBooking({ ...second, message: 'The room is closed.' });
			expect(yield* Effect.flip(client.CancelBooking(second))).toMatchObject({
				_tag: 'StatusRefused',
				status: 'declined'
			});
		})
	));

test('a removed booking leaves the list and its open detail', () =>
	run(
		Effect.gen(function* () {
			const { client } = yield* startDemo(three);
			const target = { bookingId: '2', roomId: bookingOf('2').roomId };
			const opened = yield* Latch.make();
			const detail = yield* client.BookingDetail.watch('2').pipe(
				Stream.tap(() => Latch.open(opened)),
				Stream.map(({ state }) => (state && !state.removed ? state.booking.id : null)),
				Stream.takeUntil((id) => id === null),
				Stream.runCollect,
				Effect.forkScoped
			);
			yield* Latch.await(opened);

			const receipt = yield* client.RemoveBooking(target);
			expect(idsOf(yield* client.BookingList(everything, { atLeast: receipt }))).toEqual([
				'1',
				'3'
			]);
			expect(yield* Fiber.join(detail)).toEqual(['2', null]);
			expect((yield* Effect.flip(client.RemoveBooking(target)))._tag).toBe('BookingMissing');
		})
	));

test('a list with waitsFor waits for a held projection, one without answers the old state', () =>
	run(
		Effect.gen(function* () {
			const { url, bookingIndex, nextRead } = yield* startDemo(three);
			const client = yield* DemoApi.clientHttp(url).pipe(
				Effect.provide([FetchHttpClient.layer, actAs('1')])
			);
			yield* Latch.close(bookingIndex);
			const { commits: atLeast } = yield* client.SubmitBooking(submission);
			const read = yield* nextRead('BookingList');
			const waiting = yield* client.BookingList(everything, { atLeast }).pipe(Effect.forkScoped);

			const control = yield* client.BookingPageWithoutWait(
				{ ...everything, after: null, take: 25 },
				{ atLeast }
			);
			expect(idsOf(control)).toEqual(['1', '2', '3']);

			yield* read.waitsOrAnswered;
			yield* Latch.open(bookingIndex);
			expect(idsOf(yield* Fiber.join(waiting))).toEqual(['1', '2', '3', 'new-booking']);
		})
	));

test('a dropped reply leaves one commit, and a resend returns its receipt', () =>
	run(
		Effect.gen(function* () {
			const { client, dropReplyTo } = yield* startDemo(three);
			const submit = client.SubmitBooking(submission, { commandId: 'once' });
			yield* dropReplyTo('SubmitBooking');

			expect((yield* Effect.flip(submit))._tag).toBe('RpcClientError');
			const seeded = bookingHistory(three).get(roomId)?.length ?? 0;
			const committed = { stream: `RoomCalendar/${roomId}`, version: seeded + 1 };
			expect(yield* client.BookingCount(everything, { atLeast: committed })).toBe(4);
			expect((yield* submit).commits).toContainEqual(committed);
			expect(yield* client.BookingCount(everything)).toBe(4);
		})
	));

test('the form options list the teams of each person', () =>
	run(
		Effect.gen(function* () {
			const { client } = yield* startDemo(three);
			const { rooms, persons } = yield* client.BookingOptions({});
			const teamsOf = (id: string) => persons.find((person) => person.id === id)?.teams;

			expect(rooms).toHaveLength(35);
			expect(teamsOf('1')?.map(({ name }) => name)).toEqual(['Team Heron']);
			expect(teamsOf(personId)?.map(({ id }) => id)).toEqual(teamIds);
		})
	));

test('no read of bookings answers a caller who does not say who they are', () =>
	run(
		Effect.gen(function* () {
			const { url, client } = yield* startDemo(three);
			const nobody = yield* DemoApi.clientHttp(url).pipe(
				Effect.provide([
					FetchHttpClient.layer,
					RpcMiddleware.layerClient(ActingPerson, ({ request, next }) => next(request))
				])
			);
			const answered = (from: typeof client) => {
				const page = { ...everything, after: null, take: 25 } as const;
				const reads: Readonly<Record<string, Effect.Effect<unknown, unknown>>> = {
					BookingList: from.BookingList(everything),
					BookingPage: from.BookingPage(page),
					BookingPageWithoutWait: from.BookingPageWithoutWait(page),
					BookingCount: from.BookingCount(everything),
					BookingLastPage: from.BookingLastPage({ ...everything, take: 25 }),
					BookingRecord: from.BookingRecord({ bookingId: three.bookings[0]?.id ?? '' }),
					BookingOptions: from.BookingOptions({})
				};
				return Effect.all(
					Object.entries(reads).map(([name, read]) =>
						Effect.map(Effect.exit(read), ({ _tag }) => (_tag === 'Success' ? [name] : []))
					)
				).pipe(Effect.map((names) => names.flat()));
			};
			expect(yield* answered(client)).toHaveLength(7);
			expect(yield* answered(nobody)).toEqual([]);
		})
	));
