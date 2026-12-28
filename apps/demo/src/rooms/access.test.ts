import * as Effect from 'effect/Effect';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { afterEach, expect, test } from 'vitest';
import { ActingPerson, MayOpenRooms } from '../acting.ts';
import { generateFixtures } from '../fixtures.ts';
import { persons } from '../persons.ts';
import { button, surface, visit } from '../testing/app.ts';
import type { Room } from '../room.ts';
import { startDemo } from '../testing/server.ts';
import { Rooms } from './Rooms.ts';

const { set } = Effect.runSync(generateFixtures(Date.UTC(2027, 0, 4, 12), 1000));
const few = { ...set, bookings: set.bookings.slice(0, 8) };

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

type Session = Effect.Success<ReturnType<typeof visit>>;
type Seen = {
	readonly person: { readonly role: string };
	readonly values: Partial<Room>;
};

const OFFICE = '4';
const RECEPTION = '10';
const { access, right, search } = Rooms;
const roles = persons.map(({ role }) => role);
const define = (changes: object) => Object.assign(Object.getPrototypeOf(Rooms), changes);
const giveRole = (id: string, role: string) =>
	Object.assign(persons.find((person) => person.id === id) ?? {}, { role });

afterEach(() => {
	define({ access, right, search });
	persons.forEach((person, index) => Object.assign(person, { role: roles[index] }));
});

const nameOf = (id: string) => persons.find((person) => person.id === id)?.name ?? '';
const signIn = (id: string) => button(`Sign in as ${nameOf(id)}`);
const texts = (session: Session, locator: Parameters<Session['root']['all']>[0]) =>
	session.root.all(locator).map(Locator.textOf);
const headers = (session: Session) => texts(session, HtmlLocator.role('columnheader'));
const heading = HtmlLocator.role('heading', { level: 1 });
const badge = Locator.attr('data-slot', 'badge');
const rate = HtmlLocator.label('Coins per hour (optional)');
const locked = HtmlLocator.label('Coins per hour');
const page = {
	search: '',
	filters: {},
	sort: { by: 'name', descending: false },
	after: null,
	take: 25
} as const;

const closedRate = {
	hidden: ({ person, values }: Seen) => values.status === 'closed' && person.role === 'reception'
};

test('nobody sorts by a field that some room hides from them, and everybody else does', () =>
	run(
		Effect.gen(function* () {
			define({ access: { rate: closedRate } });
			const rooms = set.rooms.map((room) => ({
				...room,
				rate: 100 + Number(room.id),
				status: room.id === '25' ? ('closed' as const) : room.status
			}));
			const { url, clientOf } = yield* startDemo({ ...few, rooms });
			const session = yield* visit(url, {
				person: RECEPTION,
				url: '/rooms?sort=rate.asc&page=2&cursor=125%3A25'
			});
			yield* session.answered;
			expect(session.history.current().url).toBe('/rooms');
			expect(headers(session)).toContain('Coins per hour');
			yield* session.expect(button('Coins per hour')).toBeAbsent();
			yield* session.expect(button('Capacity')).toExist();
			yield* session.follow('/rooms?status=closed');
			yield* session.answered;
			expect(session.rows()).toHaveLength(1);
			expect(session.rows()[0]).not.toContain('125');
			const reception = yield* clientOf(RECEPTION);
			const refused = yield* Effect.flip(
				reception.RoomPage({ ...page, sort: { by: 'rate', descending: false } })
			);
			expect(refused).toMatchObject({ _tag: 'FieldUnseen', field: 'rate' });

			const office = yield* visit(url, { person: OFFICE, url: '/rooms?sort=rate.desc' });
			yield* office.answered;
			expect(office.history.current().url).toBe('/rooms?sort=rate.desc');
			expect(office.rows()[0]).toContain('135');
		})
	));

const named = HtmlLocator.label('Name');
const intercoms = (rooms: readonly Room[]) => rooms.filter(({ icom }) => icom).length;

test.each<[string, (values: Partial<Room>) => boolean]>([
	['the ID', ({ id }) => id !== undefined],
	['a text', ({ notes }) => notes !== 'x'],
	['a number', ({ capacity = 0 }) => capacity >= 0],
	['the whole room', (values) => 'status' in values]
])('a field that a rule locks by %s keeps its sort, its filter and its search', (_, isLocked) =>
	run(
		Effect.gen(function* () {
			const lock = { readOnly: ({ values }: Seen) => isLocked(values) };
			define({ access: { name: lock, rate: lock, icom: lock } });
			const { url } = yield* startDemo(few);
			const session = yield* visit(url, { person: OFFICE, url: '/rooms?sort=rate.desc' });
			yield* session.answered;
			expect(session.history.current().url).toBe('/rooms?sort=rate.desc');
			expect(session.rows()[0]).toContain(`${Math.max(...set.rooms.map(({ rate }) => rate ?? 0))}`);
			yield* session.expect(button('Name')).toExist();
			yield* session.expect(HtmlLocator.role('combobox', { name: 'Intercom' })).toExist();
			yield* session.follow('/rooms?icom=true');
			yield* session.answered;
			expect(session.history.current().url).toBe('/rooms?icom=true');
			expect(session.rows()).toHaveLength(Math.min(25, intercoms(set.rooms)));
			const { name = '' } = set.rooms.find(({ id }) => id === '2') ?? {};
			yield* session.follow(`/rooms?search=${encodeURIComponent(name)}`);
			yield* session.answered;
			yield* session.expect(HtmlLocator.label('Search rooms')).toHaveValue(name);
			expect(session.rows().every((row) => row.includes(name))).toBe(true);
			expect(session.rows().length).toBeGreaterThan(0);
			yield* session.follow('/rooms/2/edit');
			yield* session.answered;
			yield* session.expect(named).toHaveAttribute('readonly', '');
		})
	)
);

test('a name that is locked once the room has an ID is open for a new room alone', () =>
	run(
		Effect.gen(function* () {
			define({ access: { name: { readOnly: ({ values }: Seen) => values.id !== undefined } } });
			const { url } = yield* startDemo(few);
			const session = yield* visit(url, { person: OFFICE, url: '/rooms/new' });
			yield* session.answered;
			yield* session.type(named, 'Attic');
			yield* session.type(HtmlLocator.label('Capacity'), '4');
			yield* session.click(button('Create room'));
			yield* session.answered;
			yield* session.expect(surface).toBeAbsent();
			expect(session.inputs('AddRoom')).toMatchObject([{ name: 'Attic', capacity: 4 }]);
			yield* session.follow('/rooms/2/edit');
			yield* session.answered;
			yield* session.expect(named).toHaveAttribute('readonly', '');
		})
	));

test('a field that a rule both hides and locks is hidden on every page and in every answer', () =>
	run(
		Effect.gen(function* () {
			define({ access: { rate: { hidden: () => true, readOnly: () => true } } });
			const { url, clientOf } = yield* startDemo(few);
			const session = yield* visit(url, { person: OFFICE, url: '/rooms?sort=rate.asc' });
			yield* session.answered;
			expect(session.history.current().url).toBe('/rooms');
			expect(headers(session)).not.toContain('Coins per hour');
			yield* session.follow('/rooms/2');
			yield* session.answered;
			yield* session.expect(heading).toExist();
			yield* session.expect(Locator.text('Coins per hour')).toBeAbsent();
			for (const path of ['/rooms/2/edit', '/rooms/new']) {
				yield* session.follow(path);
				yield* session.answered;
				yield* session.expect(named).toExist();
				yield* session.expect(Locator.text('Coins per hour')).toBeAbsent();
				yield* session.expect(locked).toBeAbsent();
			}
			const client = yield* clientOf(OFFICE);
			const sent = yield* client.RoomDetails({ id: '2' });
			expect(sent?.withheld).toEqual(['rate']);
			expect(sent?.record).not.toHaveProperty('rate');
			const byRate = { ...page, sort: { by: 'rate', descending: false } } as const;
			expect(yield* Effect.flip(client.RoomPage(byRate))).toMatchObject({ _tag: 'FieldUnseen' });
		})
	));

test('a search leaves out a field that some room hides, and nothing to search has no input', () =>
	run(
		Effect.gen(function* () {
			define({ search: ['name', 'notes'], access: { notes: closedRate } });
			const { url, clientOf } = yield* startDemo(few);
			const hits = Effect.fn(function* (id: string) {
				const client = yield* clientOf(id);
				const { entries } = yield* client.RoomPage({ ...page, search: 'whiteboard' });
				return entries.length;
			});
			expect(yield* hits(OFFICE)).toBeGreaterThan(0);
			expect(yield* hits(RECEPTION)).toBe(0);

			define({ search: ['notes'] });
			const session = yield* visit(url, { person: RECEPTION, url: '/rooms?search=whiteboard' });
			yield* session.answered;
			expect(session.history.current().url).toBe('/rooms');
			yield* session.expect(HtmlLocator.label('Search rooms')).toBeAbsent();
			expect(session.rows()).toHaveLength(25);
			const reception = yield* clientOf(RECEPTION);
			const refused = yield* Effect.flip(reception.RoomPage({ ...page, search: 'whiteboard' }));
			expect(refused).toMatchObject({ _tag: 'FieldUnseen', field: 'notes' });
		})
	));

test('the history hides a value from a time at which the room hid it', () =>
	run(
		Effect.gen(function* () {
			const inLargeRooms = {
				hidden: ({ person, values }: Seen) =>
					person.role === 'reception' && (values.capacity ?? 0) > 20
			};
			define({ access: { rate: inLargeRooms, notes: inLargeRooms } });
			const { url, client, clientOf } = yield* startDemo(few);
			const change = (changes: Partial<Room>) => client.ChangeRoom({ roomId: '2', changes });
			yield* change({ capacity: 30 });
			yield* change({ rate: 777, notes: 'The key lies under the mat' });
			yield* change({ capacity: 10, rate: 5, notes: '' });
			const reception = yield* clientOf(RECEPTION);
			const sent = yield* reception.RoomDetails({ id: '2' });
			expect(sent?.record.rate).toBe(5);
			expect(JSON.stringify(sent?.history)).not.toMatch(/\b777\b/);

			const session = yield* visit(url, { person: RECEPTION, url: '/rooms/2' });
			yield* session.answered;
			yield* session.expect(Locator.text('Coins per hour')).toExist();
			const history = Locator.inside(Locator.tag('section'), Locator.tag('ol'));
			expect(texts(session, history)[0]).toContain('Capacity 30 →changed to 10');
			expect(texts(session, history)[0]).not.toMatch(/Coins|Notes|under the mat/);
			const office = yield* visit(url, { person: OFFICE, url: '/rooms/2' });
			yield* office.answered;
			expect(texts(office, history)[0]).toContain('Coins per hour 777 →changed to 5');
		})
	));

test('a person from whom the status is hidden has no badge and no action that needs it', () =>
	run(
		Effect.gen(function* () {
			define({ access: { status: { hidden: () => true } } });
			const { url } = yield* startDemo({ ...few, bookings: [] });
			const session = yield* visit(url, { url: '/rooms/2' });
			yield* session.answered;
			yield* session.expect(button('Edit')).toExist();
			yield* session.expect(badge).toBeAbsent();
			yield* session.expect(button('Close room')).toBeAbsent();
		})
	));

test('a hidden name gives way to the id', () =>
	run(
		Effect.gen(function* () {
			define({ access: { name: { hidden: () => true } } });
			const { url } = yield* startDemo({ ...few, bookings: [] });
			const session = yield* visit(url, { url: '/rooms/2' });
			yield* session.answered;
			const { name = '' } = set.rooms.find(({ id }) => id === '2') ?? {};
			yield* session.expect(heading).toHaveText('2');
			yield* session.click(button('Close room'));
			yield* session.answered;
			yield* session.expect(Locator.inside(surface, Locator.text('Close 2'))).toExist();
			yield* session.click(Locator.inside(surface, button('Close room')));
			yield* session.answered;
			yield* session.expect(Locator.text('2 closed')).toExist();
			yield* session.follow('/rooms');
			yield* session.answered;
			expect(texts(session, Locator.tag('main'))[0]).not.toContain(name);
		})
	));

test('a new role gives the person its columns at the next sign-in', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo({
				...few,
				persons: set.persons.map((person) =>
					person.id === RECEPTION ? { ...person, role: 'office' as const } : person
				)
			});
			const session = yield* visit(url, { person: RECEPTION, url: '/rooms' });
			yield* session.answered;
			expect(headers(session)).not.toContain('Coins per hour');
			giveRole(RECEPTION, 'office');
			yield* session.follow('/sign-out');
			yield* session.settled;
			yield* session.click(HtmlLocator.role('combobox', { name: 'Person' }));
			yield* session.click(HtmlLocator.role('option', { name: nameOf(RECEPTION) }));
			yield* session.click(signIn(RECEPTION));
			yield* session.answered;
			yield* session.follow('/rooms');
			yield* session.answered;
			expect(headers(session)).toContain('Coins per hour');
			yield* session.expect(button('Coins per hour')).toExist();
		})
	));

test('typed input whose right is gone stays with a message and is never taken as saved', () =>
	run(
		Effect.gen(function* () {
			const { url, endSessionsOf } = yield* startDemo(few);
			const session = yield* visit(url, { person: OFFICE, url: '/rooms/2/edit' });
			yield* session.answered;
			yield* session.type(rate, '7');
			giveRole(OFFICE, 'reception');
			yield* endSessionsOf(OFFICE);
			yield* session.setVisible(false);
			yield* session.setVisible(true);
			yield* session.progressed;
			yield* session.click(signIn(OFFICE));
			yield* session.answered;
			for (let press = 0; press < 2; press += 1) {
				yield* session.click(button('Save'));
				yield* session.answered;
				yield* session.expect(locked).toHaveValue('7');
				yield* session.expect(locked).toHaveAttribute('readonly', '');
				yield* session
					.expect(HtmlLocator.role('alert'))
					.toHaveText('You can no longer change this. It will not be saved.');
				expect(texts(session, surface)[0]).not.toContain('Was 9');
			}
			expect(session.commandIds('ChangeRoom')).toEqual([]);
			yield* session.expect(Locator.text('Amber Workshop saved')).toBeAbsent();
		})
	));

test('a typed change shows and unlocks nothing that the stored room keeps from the person', () =>
	run(
		Effect.gen(function* () {
			const rooms = set.rooms.map((room) =>
				room.id === '2' ? { ...room, icom: true, notes: 'The key lies under the mat' } : room
			);
			define({
				access: {
					notes: { hidden: ({ values }: Seen) => values.icom },
					rate: { readOnly: ({ values }: Seen) => values.icom },
					capacity: { hidden: ({ values }: Seen) => !values.icom }
				}
			});
			const { url, client } = yield* startDemo({ ...few, rooms });
			const session = yield* visit(url, { person: OFFICE, url: '/rooms/2' });
			yield* session.answered;
			yield* session.click(button('Edit'));
			yield* session.answered;
			const form = () => texts(session, surface)[0];
			const notes = HtmlLocator.label('Notes (optional)');
			expect(form()).not.toContain('Notes');
			expect(form()).toContain('Capacity');
			yield* session.expect(locked).toHaveAttribute('readonly', '');

			yield* session.click(HtmlLocator.role('checkbox', { name: 'Intercom' }));
			yield* session.answered;
			expect(form()).not.toMatch(/Notes|Capacity/);
			yield* session.expect(notes).toBeAbsent();
			yield* session.expect(locked).toHaveAttribute('readonly', '');
			yield* session.click(button('Save'));
			yield* session.answered;
			expect(session.inputs('ChangeRoom')).toEqual([{ roomId: '2', changes: { icom: false } }]);
			yield* session.expect(Locator.text('The key lies under the mat')).toExist();
			const saved = yield* client.RoomDetails({ id: '2' });
			expect(saved?.record).toMatchObject({ icom: false, notes: 'The key lies under the mat' });
		})
	));

test('a rule reads an empty field as nothing, and a field that is hidden as unknown', () =>
	run(
		Effect.gen(function* () {
			const notes = HtmlLocator.label('Notes (optional)');
			const closedNotes = HtmlLocator.label('Notes');
			const free = { notes: { readOnly: ({ values }: Seen) => values.rate === null } };
			define({ access: free });
			const { url } = yield* startDemo(few);
			const session = yield* visit(url, { person: OFFICE, url: '/rooms/2/edit' });
			yield* session.answered;
			yield* session.expect(notes).toHaveAttribute('readonly', false);
			yield* session.type(rate, '');
			yield* session.expect(closedNotes).toHaveAttribute('readonly', '');
			yield* session.type(rate, '7');
			yield* session.expect(notes).toHaveAttribute('readonly', false);
			const fresh = yield* visit(url, { person: OFFICE, url: '/rooms/new' });
			yield* fresh.answered;
			yield* fresh.expect(closedNotes).toHaveAttribute('readonly', '');
			yield* fresh.type(rate, '7');
			yield* fresh.expect(notes).toHaveAttribute('readonly', false);

			define({ access: { ...free, rate: { hidden: () => true } } });
			const other = yield* visit(url, { person: OFFICE, url: '/rooms/2/edit' });
			yield* other.answered;
			yield* other.expect(locked).toBeAbsent();
			yield* other.expect(notes).toHaveAttribute('readonly', false);
		})
	));

test('the rest of a form is saved once the person has seen what stays behind', () =>
	run(
		Effect.gen(function* () {
			const { url, client } = yield* startDemo(few);
			const session = yield* visit(url, { person: OFFICE, url: '/rooms/2/edit' });
			yield* session.answered;
			yield* session.type(rate, '7');
			yield* session.type(HtmlLocator.label('Notes (optional)'), 'Mind your head.');
			define({ access: { rate: { readOnly: () => true } } });
			yield* session.click(button('Save'));
			yield* session.answered;
			expect(session.commandIds('ChangeRoom')).toEqual([]);
			yield* session.expect(HtmlLocator.role('alert')).toExist();
			yield* session.click(button('Save'));
			yield* session.answered;
			yield* session.expect(surface).toBeAbsent();
			const saved = yield* client.RoomDetails({ id: '2' });
			expect(saved?.record).toMatchObject({ notes: 'Mind your head.', rate: 9 });
		})
	));

test('the right to the list alone gives no entry and no start page', () =>
	run(
		Effect.gen(function* () {
			define({ right: { list: ActingPerson, record: MayOpenRooms } });
			const { url } = yield* startDemo(few);
			const session = yield* visit(url, { person: '6', url: '/' });
			yield* session.answered;
			expect(session.history.current().url).toBe('/overview');
			yield* session.expect(HtmlLocator.role('link', { name: 'Rooms' })).toBeAbsent();
			define({ right: { list: MayOpenRooms, record: ActingPerson } });
			yield* session.follow('/bookings?status=confirmed');
			yield* session.answered;
			yield* session.expect(HtmlLocator.role('link', { name: 'Rooms' })).toBeAbsent();
		})
	));

test.each([
	['BookingRecord', '/bookings/1', 'Reason (optional)'],
	['RoomDetails', '/rooms/2', 'Notes (optional)']
] as const)('a late answer of %s takes back nothing the person has saved', (tag, path, label) =>
	run(
		Effect.gen(function* () {
			const { url, clientOf } = yield* startDemo(few);
			const session = yield* visit(url, { url: `${path}/edit` });
			yield* session.answered;
			yield* session.streamed;
			yield* session.type(HtmlLocator.label(label), 'Typed by me');
			const late = yield* session.delayNext(tag);
			const other = yield* clientOf(OFFICE);
			const [booking] = few.bookings;
			yield* tag === 'RoomDetails'
				? other.ChangeRoom({ roomId: '2', changes: { capacity: 77 } })
				: other.ChangeBooking({
						bookingId: booking?.id ?? '',
						roomId: booking?.roomId ?? '',
						revision: 1,
						changes: { code: 'BK-777' }
					});
			yield* session.until(late.caught);
			yield* session.click(button('Save'));
			const mine = Locator.text('Typed by me');
			yield* session.answered;
			yield* session.expect(surface).toBeAbsent();
			yield* session.expect(mine).toExist();
			yield* late.release;
			yield* session.answered;
			yield* session.streamed;
			yield* session.expect(mine).toExist();
			yield* session.expect(Locator.text(tag === 'RoomDetails' ? '77' : 'BK-777')).toExist();
		})
	)
);
