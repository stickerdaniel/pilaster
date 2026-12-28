import * as Effect from 'effect/Effect';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { expect, test } from 'vitest';
import { generateFixtures } from '../fixtures.ts';
import { button, surface, visit } from '../testing/app.ts';
import { startDemo } from '../testing/server.ts';

const HOUR = 3_600_000;
const [OFFICE, RECEPTION] = ['1', '10'];
const { set } = Effect.runSync(generateFixtures(Date.UTC(2027, 0, 4, 12), 1000));
const [booking] = set.bookings as [(typeof set.bookings)[number]];
const rooms = set.rooms.filter(({ status, icom }) => status === 'open' && !icom);
const [oak, elm] = rooms as [(typeof rooms)[number], (typeof rooms)[number]];
const requestsOf = (count: number, roomOf: (index: number) => string) =>
	Array.from({ length: count }, (_, index) => ({
		...booking,
		id: `r${String(index).padStart(4, '0')}`,
		roomId: roomOf(index),
		status: 'requested' as const,
		revision: 1,
		start: booking.start + index * HOUR,
		end: booking.start + index * HOUR + HOUR / 2
	}));
const eachWithItsRoom = (count: number) => ({
	...set,
	rooms: [
		...set.rooms,
		...Array.from({ length: count }, (_, index) => ({
			...oak,
			id: `room-${index}`,
			name: `Room ${index}`
		}))
	],
	bookings: requestsOf(count, (index) => `room-${index}`)
});
const confirmed = {
	...booking,
	id: 'c1',
	roomId: elm.id,
	status: 'confirmed' as const,
	revision: 2,
	start: booking.start + 100 * HOUR,
	end: booking.start + 101 * HOUR
};
const three = {
	...set,
	bookings: [...requestsOf(3, (index) => (index < 2 ? oak : elm).id), confirmed]
};

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

type Session = Effect.Success<ReturnType<typeof visit>>;
type Target = Parameters<typeof Locator.inside>[1];

const shown = (text: string) => Locator.text(text);
const item = (name: string) => HtmlLocator.role('menuitem', { name });
const boxOf = (name: string) => HtmlLocator.role('checkbox', { name: `Select ${name}` });
const pageBox = HtmlLocator.role('checkbox', { name: 'Select this page' });
const press = (session: Session, target: Target) =>
	Effect.andThen(session.click(target), session.answered);
const all = (session: Session, target: Locator.Locator) =>
	session.root.all(target).flatMap((node) => ('attrs' in node ? [node] : []));
const firstOf = (target: Locator.Locator) =>
	Locator.make(`the first ${target.description}`, (root) => Locator.all(root, target).slice(0, 1));
const tickedIn = (session: Session) =>
	all(session, HtmlLocator.role('checkbox', { checked: true })).map(
		({ attrs }) => attrs?.['aria-label']
	);
const openItems = (session: Session) =>
	all(session, HtmlLocator.role('menuitem'))
		.filter(({ attrs }) => attrs?.['aria-disabled'] !== 'true')
		.map(Locator.textOf);
const itemsOf = (session: Session) =>
	session.root
		.all(HtmlLocator.role('menuitem'))
		.map((item) => Locator.textOf(item).replace(' (opens in a new tab)', ''));
const open = Effect.fn(function* (url: string, path = '/requests', person?: string) {
	const session = yield* visit(url, { url: path, ...(person !== undefined && { person }) });
	yield* session.answered;
	return session;
});

test('a row of a request opens its room, and the list offers what its queries take', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(three);
			const session = yield* open(url);
			yield* session.expect(HtmlLocator.role('heading', { level: 1 })).toHaveText('Requests');
			yield* session.expect(shown('3 requests')).toExist();
			const headers = session.root.all(HtmlLocator.role('columnheader')).map(Locator.textOf);
			expect(headers).toEqual(['', 'Room', 'Start', 'Person', 'Actions']);
			const links = all(session, Locator.inside(Locator.tag('tbody'), HtmlLocator.role('link')));
			expect(links.map(({ attrs }) => attrs?.['href'])).toEqual(
				[oak, oak, elm].map(({ id }) => `/rooms/${id}`)
			);
			yield* session.type(HtmlLocator.label('Search requests'), elm.name);
			yield* session.wait('300 millis');
			yield* session.answered;
			expect(session.rows()).toHaveLength(1);
			yield* session.expect(HtmlLocator.role('link', { name: 'Show all rooms' })).toExist();
		})
	));

test('a person who picks a first day sees and counts the requests from this day on', () =>
	run(
		Effect.gen(function* () {
			const daily = three.bookings.map((each, index) => ({
				...each,
				start: booking.start + index * 48 * HOUR,
				end: booking.start + index * 48 * HOUR + HOUR
			}));
			const { url } = yield* startDemo({ ...three, bookings: daily });
			const session = yield* visit(url, { url: '/requests', measured: true });
			yield* session.answered;
			yield* session.expect(shown('3 requests')).toExist();
			yield* press(session, button('Start: any'));
			const from = new Date(booking.start + 48 * HOUR).toLocaleDateString('en-CA');
			yield* session.type(Locator.inside(surface, HtmlLocator.label('From')), from);
			yield* session.wait('300 millis');
			yield* session.answered;
			expect(session.history.current().url).toBe(`/requests?start=${from}..`);
			expect(session.rows()).toHaveLength(2);
			yield* session.expect(shown('2 requests')).toExist();
		})
	));

test('two requests for one room are ticked together, and the run takes the room once', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(three);
			const session = yield* open(url);
			yield* press(session, firstOf(boxOf(oak.name)));
			expect(tickedIn(session)).toEqual([`Select ${oak.name}`, `Select ${oak.name}`]);
			yield* session.expect(shown('1 room selected')).toExist();
			yield* press(session, boxOf(elm.name));
			yield* session.expect(shown('2 rooms selected')).toExist();
			yield* session.expect(HtmlLocator.role('button', { name: /^Select all/ })).toBeAbsent();
			yield* press(session, button('Actions for 2 selected rooms'));
			yield* press(session, item('Close 2 rooms for bookings'));
			yield* session.expect(Locator.inside(surface, shown(`${oak.name}, ${elm.name}`))).toExist();
			yield* press(session, Locator.inside(surface, button('Close 2 rooms for bookings')));
			expect(session.inputs('CloseRoomOnMany')).toMatchObject([
				{ chosen: { ids: [oak.id, elm.id] } }
			]);
		})
	));

test('60 requests offer no way to all of them, and a run takes the 25 rooms of the page', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(eachWithItsRoom(60));
			const session = yield* open(url);
			yield* session.expect(shown('60 requests')).toExist();
			yield* press(session, pageBox);
			yield* session.expect(shown('25 rooms selected')).toExist();
			yield* session.expect(HtmlLocator.role('button', { name: /^Select all/ })).toBeAbsent();
			yield* press(session, button('Actions for 25 selected rooms'));
			yield* press(session, item('Close 25 rooms for bookings'));
			yield* press(session, Locator.inside(surface, button('Close 25 rooms for bookings')));
			const ids = Array.from({ length: 25 }, (_, index) => `room-${index}`);
			expect(session.inputs('CloseRoomOnMany')).toMatchObject([{ chosen: { ids } }]);
		})
	));

test('the box after a thousand rooms stays empty, and the list names the limit alone', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(eachWithItsRoom(1010));
			const session = yield* open(url, '/requests?page_size=100');
			for (let page = 1; page <= 10; page += 1) {
				yield* press(session, pageBox);
				yield* press(session, button('Go to next page'));
			}
			yield* press(session, boxOf('Room 1000'));
			yield* session.expect(shown('An action takes 1,000 ticked rows.')).toExist();
			expect(tickedIn(session)).toEqual([]);
			yield* session.expect(button('Actions for 1,000 selected rooms')).toExist();
			yield* session.expect(HtmlLocator.role('button', { name: /^Select all/ })).toBeAbsent();
		})
	));

test('the menu of a row reads the room when it opens, and an action runs on the room', () =>
	run(
		Effect.gen(function* () {
			const { url, client } = yield* startDemo(three);
			const session = yield* open(url);
			expect(session.inputs('RoomDetails')).toEqual([]);
			yield* session.hold(['RoomDetails']);
			yield* session.click(button(`Actions for ${elm.name}`));
			yield* session.progressed;
			const items = ['Close room', 'Edit', 'Room on the website'];
			expect(itemsOf(session)).toEqual([
				...items,
				`Only ${set.persons.find(({ id }) => id === booking.personId)?.name}`
			]);
			expect(openItems(session)).toHaveLength(1);
			yield* session.answered;
			expect(itemsOf(session).slice(0, 3)).toEqual(items);
			expect(openItems(session)).toHaveLength(4);
			yield* press(session, item('Close room'));
			yield* press(session, Locator.inside(surface, button('Close room')));
			const room = yield* client.RoomDetails({ id: elm.id });
			expect(room?.record).toMatchObject({ status: 'closed' });
			yield* press(session, button(`Actions for ${elm.name}`));
			expect(openItems(session)).not.toContain('Close room');
			expect(itemsOf(session).slice(0, 3)).toEqual(items);
		})
	));

test('a request that moves to another room closes the actions until the new room arrives', () =>
	run(
		Effect.gen(function* () {
			const { url, client } = yield* startDemo({ ...three, bookings: requestsOf(1, () => oak.id) });
			const session = yield* open(url);
			yield* press(session, button(`Actions for ${oak.name}`));
			expect(openItems(session)).toContain('Close room');
			yield* press(session, button(`Actions for ${oak.name}`));
			yield* client.ChangeBooking({
				bookingId: 'r0000',
				roomId: oak.id,
				revision: 1,
				changes: { roomId: elm.id }
			});
			yield* session.hold(['RoomDetails']);
			yield* session.setVisible(false);
			yield* session.setVisible(true);
			yield* session.progressed;
			yield* session.click(button(`Actions for ${elm.name}`));
			yield* session.progressed;
			expect(itemsOf(session)).toContain('Close room');
			expect(openItems(session)).toHaveLength(1);
			yield* session.answered;
			yield* press(session, item('Close room'));
			yield* press(session, Locator.inside(surface, button('Close room')));
			expect(session.inputs('CloseRoom')).toMatchObject([{ roomId: elm.id }]);
		})
	));

test('an action on a room reads the requests again', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(three);
			const session = yield* open(url);
			yield* press(session, button(`Actions for ${elm.name}`));
			yield* press(session, item('Close room'));
			session.inputs('');
			yield* press(session, Locator.inside(surface, button('Close room')));
			yield* session.wait('1 second');
			yield* session.answered;
			expect(session.inputs('RequestPage')).not.toEqual([]);
		})
	));

test('the server knows no lens with rows of its own by name, so a run on all of it changes no room', () =>
	run(
		Effect.gen(function* () {
			const { client } = yield* startDemo(three);
			const chosen = { search: '', filters: {}, lens: 'Requests' };
			const refused = yield* Effect.exit(client.CloseRoomOnMany({ id: 'all', chosen }));
			expect(refused._tag).toBe('Failure');
			const room = yield* client.RoomDetails({ id: oak.id });
			expect(room?.record).toMatchObject({ status: 'open' });
			expect((yield* client.PilasterPulse({ desk: null })).runs).toEqual([]);
		})
	));

test('a person with one of the two rights gets no request, and the menu leaves the lens out', () =>
	run(
		Effect.gen(function* () {
			const { url, clientOf } = yield* startDemo(three);
			const asked = { search: '', filters: {} };
			const listing = {
				...asked,
				sort: { by: 'start' as const, descending: false },
				take: 25 as const
			};
			const answers = Effect.fn(function* (person: string) {
				const client = yield* clientOf(person);
				const each = yield* Effect.all([
					Effect.exit(client.RequestPage({ ...listing, after: null })),
					Effect.exit(client.RequestCount(asked)),
					Effect.exit(client.RequestLastPage(listing))
				]);
				return each.map(({ _tag }) => _tag);
			});
			const personOf = (role: string) =>
				set.persons.find((person) => person.role === role)?.id ?? '';
			expect(yield* answers(OFFICE)).toEqual(['Success', 'Success', 'Success']);
			expect(yield* answers(RECEPTION)).toEqual(['Success', 'Success', 'Success']);
			for (const role of ['member', 'caretaker'])
				expect(yield* answers(personOf(role))).toEqual(['Failure', 'Failure', 'Failure']);
			const caretaker = yield* open(url, '/rooms', personOf('caretaker'));
			yield* caretaker.expect(HtmlLocator.role('link', { name: 'Requests' })).toBeAbsent();
			const refused = yield* open(url, '/requests', personOf('caretaker'));
			yield* refused.expect(shown('This page does not exist.')).toExist();
			const reception = yield* open(url, '/requests', RECEPTION);
			yield* reception.expect(HtmlLocator.role('checkbox')).toBeAbsent();
			expect(reception.rows()).toHaveLength(3);
		})
	));
