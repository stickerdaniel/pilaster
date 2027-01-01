import * as Effect from 'effect/Effect';
import * as KeyValueStore from 'effect/persistence/KeyValueStore';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { afterEach, expect, test } from 'vitest';
import { toInput } from '../bookings/format.ts';
import { generateFixtures } from '../fixtures.ts';
import { Repairs } from '../repairs/Repairs.ts';
import { button, surface, visit } from '../testing/app.ts';
import { startDemo } from '../testing/server.ts';
import { openStreet } from '../testing/open-street.ts';

const HOUR = 3_600_000;
const { set, manifest } = Effect.runSync(generateFixtures(Date.UTC(2027, 0, 4, 12), 1000));

const OFFICE = '1';
const RECEPTION = '10';
const ROW_READS = ['BookingPage', 'BookingLastPage', 'BookingActions'];

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

const { access } = Repairs;
const hide = (changes: object) =>
	Object.assign(Object.getPrototypeOf(Repairs), { access: { ...access, ...changes } });
afterEach(() => hide({}));

type Seen = {
	readonly person: { readonly role: string };
	readonly values: { readonly cost?: number | null };
};
type Session = Effect.Success<ReturnType<typeof visit>>;
type Target = Parameters<typeof Locator.inside>[1];

const idsOf = (records: ReadonlyArray<{ readonly id: string }>) => records.map(({ id }) => id);
const bookingsOf = (room: string) =>
	set.bookings.filter(({ roomId }) => roomId === room).toSorted((a, b) => a.start - b.start);
const repairsOf = (room: string) =>
	set.repairs.filter(({ roomId, archived }) => roomId === room && !archived);

const { roomId: ROOM, name: ROOM_NAME, bookingIds } = manifest.R4;
const PAGE = `/rooms/${ROOM}`;
const own = bookingsOf(ROOM);
const [other] = set.rooms as [(typeof set.rooms)[number]];
const ofTwoRooms = { ...set, bookings: [...own, ...bookingsOf(other.id)] };

const heading = HtmlLocator.role('heading', { level: 1 });
const shown = (text: string) => Locator.text(text);
const input = (label: string) => HtmlLocator.label(label);
const picker = (name: string) => HtmlLocator.role('combobox', { name });
const listed = (list: string) => HtmlLocator.role('region', { name: list });
const within = (list: string, target: Target) => Locator.inside(listed(list), target);
const fold = (list: string) => within(list, button(list));

const idsIn = (session: Session, list: string) =>
	session.root
		.all(within(list, Locator.inside(Locator.tag('tbody'), HtmlLocator.role('link'))))
		.flatMap((node) => ('attrs' in node ? [String(node.attrs?.['href']).split('/').at(-1)] : []));
const headersIn = (session: Session, list: string) =>
	session.root.all(within(list, HtmlLocator.role('columnheader'))).map(Locator.textOf);
const rowsIn = (session: Session, list: string) =>
	session.root
		.all(within(list, Locator.inside(Locator.tag('tbody'), Locator.tag('tr'))))
		.map(Locator.textOf);

const choose = Effect.fn(function* (session: Session, target: Target, option: string) {
	yield* session.click(target);
	yield* session.click(HtmlLocator.role('option', { name: option }));
	yield* session.answered;
});
const press = (session: Session, target: Target) =>
	Effect.andThen(session.click(target), session.answered);
const openRoom = Effect.fn(function* (
	url: string,
	options: NonNullable<Parameters<typeof visit>[1]> = {}
) {
	const session = yield* visit(url, { url: PAGE, ...options });
	yield* session.answered;
	return session;
});
const refocus = (session: Session) =>
	Effect.gen(function* () {
		yield* session.setVisible(false);
		yield* session.setVisible(true);
		yield* session.answered;
	});

test('a room shows its name and its first bookings, and a person can choose more rows', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(set);
			const session = yield* openRoom(url);
			yield* session.expect(heading).toHaveText(ROOM_NAME);
			expect(idsIn(session, 'Bookings')).toEqual(bookingIds.slice(0, 5));
			yield* choose(session, within('Bookings', picker('Rows per page')), '25');
			expect(idsIn(session, 'Bookings')).toEqual(bookingIds);
			expect(session.history.current().url).toBe(`${PAGE}?bookings.page_size=25`);
		})
	));

test('a list of a room searches, sorts, filters and pages like the list page, without the room', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(set);
			const page = yield* visit(url);
			yield* page.answered;
			const session = yield* openRoom(url, { measured: true });
			const columns = page.root.all(HtmlLocator.role('columnheader')).map(Locator.textOf);
			expect(columns).toContain('Room');
			expect(headersIn(session, 'Bookings')).toEqual(columns.filter((title) => title !== 'Room'));
			yield* session.expect(within('Bookings', shown(`${own.length}`))).toExist();

			const [first] = own as [(typeof own)[number]];
			const itemsFor = Effect.fn(function* (at: Session) {
				yield* at.click(button(`Actions for ${first.code}`));
				const items = at.root.all(HtmlLocator.role('menuitem')).map(Locator.textOf);
				yield* at.click(button(`Actions for ${first.code}`));
				return items;
			});
			const inRoom = yield* itemsFor(session);
			const [room = '', ...others] = (yield* itemsFor(page)).filter((item) =>
				item.startsWith('Only ')
			);
			expect(room).toBe(`Only ${set.rooms.find(({ id }) => id === ROOM)?.name}`);
			expect(others).toHaveLength(2);
			expect([...inRoom, room].toSorted()).toEqual((yield* itemsFor(page)).toSorted());

			yield* press(session, within('Bookings', button('Go to last page')));
			const rest = own.length % 5 || 5;
			expect(idsIn(session, 'Bookings')).toEqual(idsOf(own.slice(-rest)));

			yield* press(session, within('Bookings', button('Start')));
			expect(idsIn(session, 'Bookings')).toEqual(idsOf(own.toReversed().slice(0, 5)));

			yield* choose(session, within('Bookings', button('All statuses')), 'Requested');
			const requested = own.filter(({ status }) => status === 'requested').toReversed();
			expect(idsIn(session, 'Bookings')).toEqual(idsOf(requested.slice(0, 5)));
			yield* session.expect(within('Bookings', shown(`${requested.length}`))).toExist();
			yield* press(session, within('Bookings', button('Clear all')));

			const person = set.persons.find(({ id }) => id === first.personId);
			yield* session.type(within('Bookings', input('Search bookings')), person?.name ?? '');
			yield* session.wait('300 millis');
			yield* session.answered;
			const theirs = own.filter(({ personId }) => personId === first.personId).toReversed();
			expect(idsIn(session, 'Bookings')).toEqual(idsOf(theirs.slice(0, 5)));
			expect(theirs.length).toBeLessThan(own.length);
		})
	));

test('a list of a room shows its archived records on request', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo({ ...set, bookings: [] });
			const old = set.repairs.find(({ archived }) => archived);
			const room = old?.roomId ?? '';
			const session = yield* openRoom(url, { url: `/rooms/${room}` });
			expect(idsIn(session, 'Repairs').toSorted()).toEqual(idsOf(repairsOf(room)).toSorted());
			yield* press(session, within('Repairs', HtmlLocator.role('link', { name: 'Archived 1' })));
			expect(idsIn(session, 'Repairs')).toEqual([old?.id]);
			yield* session
				.expect(within('Repairs', Locator.attr('aria-current', 'page')))
				.toHaveText('Archived 1');
		})
	));

test('the address keeps each list apart, and reload, Back and a second window show the same rows', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(ofTwoRooms);
			const session = yield* openRoom(url, { measured: true });
			const before = rowsIn(session, 'Repairs');
			expect(before.length).toBeGreaterThan(1);
			yield* choose(session, within('Bookings', button('All statuses')), 'Confirmed');
			yield* press(session, within('Bookings', button('Go to next page')));
			const second = idsIn(session, 'Bookings');
			const confirmed = own.filter(({ status }) => status === 'confirmed');
			expect(second).toEqual(idsOf(confirmed.slice(5, 10)));
			expect(rowsIn(session, 'Repairs')).toEqual(before);

			yield* press(session, within('Repairs', button('Title')));
			const sorted = rowsIn(session, 'Repairs');
			expect(idsIn(session, 'Bookings')).toEqual(second);
			const { url: address } = session.history.current();

			const window = yield* openRoom(url, { url: address, person: '4' });
			expect(idsIn(window, 'Bookings')).toEqual(second);
			expect(rowsIn(window, 'Repairs')).toEqual(sorted);

			session.history.go(-2);
			yield* session.answered;
			expect(idsIn(session, 'Bookings')).toEqual(idsOf(confirmed.slice(0, 5)));
			session.history.go(1);
			yield* session.answered;
			expect(idsIn(session, 'Bookings')).toEqual(second);
		})
	));

test('total, pages and last page of a list count only the rows of this room that the person may see', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo({ ...set, bookings: [] });
			const secret = set.repairs.find(
				({ internal, archived, roomId }) => internal && !archived && repairsOf(roomId).length > 1
			);
			const room = secret?.roomId ?? '';
			const repairs = repairsOf(room);
			const open = repairs.filter(({ internal }) => !internal);
			expect(open.length).toBe(repairs.length - 1);
			for (const [person, visible] of [
				[OFFICE, repairs],
				[RECEPTION, open]
			] as const) {
				const session = yield* openRoom(url, { url: `/rooms/${room}`, person });
				expect(idsIn(session, 'Repairs').toSorted()).toEqual(idsOf(visible).toSorted());
				yield* session.expect(within('Repairs', shown(`${visible.length}`))).toExist();
				yield* session
					.expect(within('Repairs', button('Go to last page')))
					.toHaveAttribute('aria-disabled', 'true');
			}
		})
	));

const withoutTimes = (answers: object) =>
	JSON.stringify(answers, (key, value: unknown) =>
		key === 'createdAt' || key === 'changedAt' ? undefined : value
	);

test('a list of a room answers as if the rows that it leaves out did not exist', () =>
	run(
		Effect.gen(function* () {
			const members = idsOf(set.persons.filter(({ role }) => role === 'member'));
			const member = own.find(({ personId }) => members.includes(personId))?.personId ?? '';
			const mine = own.filter(({ personId }) => personId === member);
			const [secret] = set.repairs.filter(
				({ internal, archived, roomId }) => internal && !archived && repairsOf(roomId).length > 1
			);
			const room = secret?.roomId ?? '';
			const open = repairsOf(room).filter(({ internal }) => !internal);
			expect(mine.length).toBeGreaterThan(1);
			const answers = Effect.fn(function* (given: typeof set) {
				const demo = yield* startDemo(given);
				const theirs = yield* demo.clientOf(member);
				const reception = yield* demo.clientOf(RECEPTION);
				const bookings = { search: '', roomId: [ROOM] } as const;
				const byStart = { ...bookings, sortBy: 'start', descending: false, take: 5 } as const;
				const repairs = { search: '', filters: { roomId: [room] } } as const;
				const byDue = { ...repairs, sort: { by: 'due', descending: false }, take: 5 } as const;
				const first = yield* theirs.BookingPage({ ...byStart, after: null });
				return {
					bookings: [
						first,
						yield* theirs.BookingPage({ ...byStart, after: first.next }),
						yield* theirs.BookingCount(bookings),
						yield* theirs.BookingLastPage(byStart)
					],
					repairs: [
						yield* reception.RepairPage({ ...byDue, after: null }),
						yield* reception.RepairCount(repairs),
						yield* reception.RepairLastPage(byDue)
					]
				};
			});
			const among = yield* answers(set);
			const alone = yield* answers({ ...set, bookings: mine, repairs: open });
			expect(withoutTimes(among)).toBe(withoutTimes(alone));
			expect(among.bookings[2]).toBe(mine.length);
			expect(among.repairs[1]).toBe(open.length);
		})
	));

test('a person without the right to a list sees neither the list nor its name, and nothing is read', () =>
	run(
		Effect.gen(function* () {
			const office = yield* openStreet(OFFICE);
			yield* office.session.answered;
			yield* office.session.expect(listed('Lamps')).toExist();
			expect(office.asked).toContain('Lamps');
			const reception = yield* openStreet(RECEPTION);
			yield* reception.session.answered;
			expect(idsIn(reception.session, 'Trees')).toEqual(['oak']);
			yield* reception.session.expect(listed('Lamps')).toBeAbsent();
			yield* reception.session.expect(shown('Lamps')).toBeAbsent();
			expect(reception.asked).not.toContain('Lamps');
		})
	));

test('a person from whom a repair can hide its room gets no list of repairs, also from the server', () =>
	run(
		Effect.gen(function* () {
			hide({
				roomId: {
					hidden: ({ person, values }: Seen) =>
						person.role !== 'office' && (values.cost ?? 0) > 100_000
				}
			});
			const demo = yield* startDemo({ ...set, bookings: [] });
			const session = yield* openRoom(demo.url, { person: RECEPTION });
			yield* session.expect(listed('Bookings')).toExist();
			yield* session.expect(listed('Repairs')).toBeAbsent();
			const reads = ['RepairPage', 'RepairCount', 'RepairLastPage'];
			expect(reads.flatMap((tag) => session.commandIds(tag))).toEqual([]);

			const repairs = { search: '', filters: { roomId: [ROOM] } } as const;
			const byDue = { ...repairs, sort: { by: 'due', descending: false }, take: 5 } as const;
			const reception = yield* demo.clientOf(RECEPTION);
			const calls = [
				reception.RepairPage({ ...byDue, after: null }),
				reception.RepairCount(repairs),
				reception.RepairLastPage(byDue)
			];
			for (const call of calls)
				expect(yield* Effect.flip(Effect.asVoid<unknown, unknown, never>(call))).toMatchObject({
					_tag: 'FieldUnseen',
					field: 'roomId'
				});
			expect(yield* demo.client.RepairCount(repairs)).toBe(repairsOf(ROOM).length);
		})
	));

test('a record with three lists has a row of links to them, in the order of the declaration', () =>
	run(
		Effect.gen(function* () {
			const links = Locator.inside(
				HtmlLocator.role('navigation', { name: 'Lists' }),
				HtmlLocator.role('link')
			);
			const { session } = yield* openStreet(OFFICE);
			yield* session.answered;
			expect(session.root.all(links).map(Locator.textOf)).toEqual(['Trees', 'Lamps', 'Shops']);
			const { session: narrow } = yield* openStreet(RECEPTION);
			yield* narrow.answered;
			yield* narrow.expect(listed('Shops')).toExist();
			yield* narrow.expect(links).toBeAbsent();
		})
	));

test.each([
	['a record of another street', 'short'],
	['a record that leaves its street out', null]
])('a list fails and names the filter that its source ignores, for %s', (_, streetOfOak) =>
	expect(
		run(Effect.flatMap(openStreet(OFFICE, streetOfOak), ({ session }) => session.answered))
	).rejects.toThrow('The source of Trees ignores the filter streetId')
);

test('a folded list reads nothing, and the browser keeps it folded for every room', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(ofTwoRooms);
			const store = yield* Effect.provide(KeyValueStore.KeyValueStore, KeyValueStore.layerMemory);
			const session = yield* openRoom(url, { store });
			yield* session.click(fold('Bookings'));
			yield* session.expect(fold('Bookings')).toHaveAttribute('aria-expanded', 'false');
			expect(idsIn(session, 'Bookings')).toEqual([]);

			const again = yield* openRoom(url, { url: `/rooms/${other.id}`, store });
			yield* again.expect(fold('Bookings')).toHaveAttribute('aria-expanded', 'false');
			expect(rowsIn(again, 'Repairs').length).toBeGreaterThan(0);
			const ofRoom = expect.objectContaining({ roomId: [other.id] });
			expect(ROW_READS.flatMap((tag) => again.commandIds(tag))).toEqual([]);
			expect(again.inputs('BookingCount')).not.toContainEqual(ofRoom);

			yield* press(again, fold('Bookings'));
			expect(again.inputs('BookingCount')).toContainEqual(ofRoom);
			expect(idsIn(again, 'Bookings')).toEqual(idsOf(bookingsOf(other.id).slice(0, 5)));
		})
	));

const fillBooking = Effect.fn(function* (session: Session, start: number) {
	yield* choose(session, picker('Person'), set.persons[0]?.name ?? '');
	yield* choose(session, picker('Team'), set.teams[0]?.name ?? '');
	yield* session.type(input('Start'), toInput(start));
	yield* session.type(Locator.inside(surface, input('End')), toInput(start + HOUR));
});

test('a booking made from the room has the room chosen and stands in its list after the save', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo({ ...set, bookings: set.bookings.slice(0, 8) });
			const session = yield* openRoom(url);
			const [only] = own as [(typeof own)[number]];
			expect(idsIn(session, 'Bookings')).toEqual([only.id]);

			yield* press(session, within('Bookings', button('New booking')));
			yield* session.expect(picker('Room')).toHaveText(ROOM_NAME);
			yield* session.click(Locator.inside(surface, button('Cancel')));
			yield* session.answered;
			yield* session.expect(surface).toBeAbsent();
			expect(session.history.current().url).toBe(PAGE);

			yield* press(session, within('Bookings', button('New booking')));
			yield* fillBooking(session, only.end + HOUR);
			yield* press(session, button('Create booking'));
			yield* session.expect(surface).toBeAbsent();
			yield* session.expect(heading).toHaveText(ROOM_NAME);
			expect(session.history.current().url).toBe(PAGE);
			expect(idsIn(session, 'Bookings')).toHaveLength(2);
			expect(rowsIn(session, 'Bookings')[1]).toContain('BK-9');
			yield* session.expect(within('Bookings', shown('2'))).toExist();
			yield* press(session, button('Open'));
			yield* session.expect(heading).toHaveText('BK-9');
		})
	));

test('the form of a list opens over the room from its address alone, and Cancel stays there', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(ofTwoRooms);
			const session = yield* openRoom(url, { url: `/bookings/new?roomId=${ROOM}` });
			yield* session.expect(picker('Room')).toHaveText(ROOM_NAME);
			yield* press(session, Locator.inside(surface, button('Cancel')));
			yield* session.expect(heading).toHaveText(ROOM_NAME);
			expect(idsIn(session, 'Bookings')).toEqual(bookingIds.slice(0, 5));
			expect(session.history.current().url).toBe(PAGE);
		})
	));

const manyRooms = Array.from({ length: 60 }, (_, index) => ({
	...other,
	id: `more-${index}`,
	name: `Zenith ${index + 10}`
}));

test('a repair made from a room has it chosen, also when more rooms exist than a choice shows', () =>
	run(
		Effect.gen(function* () {
			const rooms = [...set.rooms, ...manyRooms];
			const { url } = yield* startDemo({ ...set, bookings: [], rooms });
			const session = yield* openRoom(url, { url: '/rooms/more-59' });
			yield* press(session, within('Repairs', button('New repair')));
			yield* session.expect(picker('Room')).toHaveText('Zenith 69');
			yield* session.type(input('Title'), 'Blinds torn');
			yield* press(session, button('Create repair'));
			yield* session.expect(heading).toHaveText('Zenith 69');
			expect(rowsIn(session, 'Repairs')[0]).toContain('Blinds torn');
		})
	));

test('a closed room is not chosen in the form of its list, however many rooms exist', () =>
	run(
		Effect.gen(function* () {
			for (const more of [[], manyRooms]) {
				const [closed, ...open] = [...set.rooms, ...more];
				const rooms = [{ ...(closed as typeof other), status: 'closed' as const }, ...open];
				const { url } = yield* startDemo({ ...set, bookings: [], rooms });
				const session = yield* openRoom(url, { url: `/rooms/${closed?.id}` });
				yield* press(session, within('Repairs', button('New repair')));
				yield* session.expect(picker('Room')).toHaveText('Choose a room');
			}
		})
	));

test('a list is read again after an action in it, an action on the room, on focus and on a page', () =>
	run(
		Effect.gen(function* () {
			const demo = yield* startDemo(ofTwoRooms);
			const session = yield* openRoom(demo.url);
			const [first, second] = own.filter(({ status }) => status === 'confirmed') as [
				(typeof own)[number],
				(typeof own)[number]
			];
			const reads = () => session.inputs('BookingPage').length;
			const rowOf = (code: string) =>
				rowsIn(session, 'Bookings').find((text) => text.startsWith(code));
			reads();

			yield* session.pick(first.id, 'Cancel booking');
			yield* press(session, Locator.inside(surface, button('Cancel booking')));
			expect(rowOf(first.code)).toContain('Canceled');
			expect(reads()).toBeGreaterThan(0);

			yield* session.click(button('Close room'));
			yield* press(session, Locator.inside(surface, button('Close room')));
			expect(reads()).toBeGreaterThan(0);

			const receipt = yield* demo.client.CancelBooking({ bookingId: second.id, roomId: ROOM });
			yield* demo.client.BookingCount({ search: '' }, { atLeast: receipt });
			yield* refocus(session);
			expect(rowOf(second.code)).toContain('Canceled');
			expect(reads()).toBeGreaterThan(0);

			yield* press(session, within('Bookings', button('Go to next page')));
			expect(reads()).toBeGreaterThan(0);
		})
	));
