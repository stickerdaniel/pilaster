import * as Effect from 'effect/Effect';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { afterEach, expect, test } from 'vitest';
import { NearName, WatchNames } from '#repo/ui/internal';
import { generateFixtures } from '../fixtures.ts';
import { button, visit } from '../testing/app.ts';
import { startDemo } from '../testing/server.ts';
import { Rooms } from './Rooms.ts';

const { set, manifest } = Effect.runSync(generateFixtures(Date.UTC(2027, 0, 4, 12), 1000));
const few = { ...set, bookings: set.bookings.slice(0, 8), quotes: [] };

const OFFICE = '1';
const RECEPTION = '10';
const MEMBER = '3';

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

const { access } = Rooms;
const setAccess = (changes: object) =>
	Object.assign(Object.getPrototypeOf(Rooms), { access: { ...access, ...changes } });
afterEach(() => setAccess({}));

type Session = Effect.Success<ReturnType<typeof visit>>;
type Booking = (typeof set.bookings)[number];
type Seen = { readonly person: { readonly role: string } };

const { roomId: ROOM, name: ROOM_NAME } = manifest.R4;
const internal = set.repairs.find(({ internal }) => internal);
const card = Locator.attr('data-slot', 'preview-card-content');
const inCard = (tag: string) => Locator.inside(card, Locator.tag(tag));

const texts = (session: Session, locator: Parameters<Session['root']['all']>[0]) =>
	session.root.all(locator).map(Locator.textOf);

const open = Effect.fn(function* (person: string, held = false) {
	const { url } = yield* startDemo(few);
	const session = yield* visit(url, { person });
	yield* session.answered;
	if (held) yield* session.hold(['RoomDetails']);
	session.inputs('');
	yield* session.play.mounted(NearName, undefined);
	yield* session.progressed;
	return session;
});

const point = Effect.fn(function* (
	session: Session,
	related: { readonly resource?: string; readonly id?: string; readonly name?: string } = {}
) {
	yield* session.play.mounted(WatchNames, {
		resource: 'Rooms',
		id: ROOM,
		name: ROOM_NAME,
		anchor: 'related-1',
		...related
	});
	yield* session.progressed;
});

test('the preview has the title, the badge and the first five fields of the page', () =>
	run(
		Effect.gen(function* () {
			const session = yield* open(OFFICE);
			yield* point(session);
			expect(texts(session, inCard('p'))).toEqual([ROOM_NAME]);
			expect(texts(session, Locator.inside(card, Locator.attr('data-slot', 'badge')))).toEqual([
				'Open'
			]);
			const [titles, values] = [texts(session, inCard('dt')), texts(session, inCard('dd'))];
			expect(titles).toHaveLength(5);

			yield* session.follow(`/rooms/${ROOM}`);
			yield* session.answered;
			expect(texts(session, Locator.tag('dt')).slice(0, 5)).toEqual(titles);
			expect(texts(session, Locator.tag('dd')).slice(0, 5)).toEqual(values);
		})
	));

test('a field hidden from this person is absent, and the next one takes its place', () =>
	run(
		Effect.gen(function* () {
			setAccess({ capacity: { hidden: ({ person }: Seen) => person.role === 'reception' } });
			const office = yield* open(OFFICE);
			yield* point(office);
			expect(texts(office, inCard('dt'))).toContain('Capacity');

			const session = yield* open(RECEPTION, true);
			yield* point(session);
			yield* session.expect(card).toExist();
			expect(texts(session, inCard('dt'))).not.toContain('Capacity');
			yield* session.answered;
			const titles = texts(session, inCard('dt'));
			expect(titles).toHaveLength(5);
			expect(titles).not.toContain('Capacity');

			yield* session.follow(`/rooms/${ROOM}`);
			yield* session.answered;
			expect(texts(session, Locator.tag('dt')).slice(0, 5)).toEqual(titles);
		})
	));

test('the preview has its title and its rows before the answer', () =>
	run(
		Effect.gen(function* () {
			const session = yield* open(OFFICE, true);
			yield* point(session);
			expect(texts(session, inCard('p'))).toEqual([ROOM_NAME]);
			const titles = texts(session, inCard('dt'));
			expect(titles).toHaveLength(5);
			expect(texts(session, inCard('dd')).join('')).toBe('');
			yield* session.answered;
			expect(texts(session, inCard('dt'))).toEqual(titles);
			expect(texts(session, inCard('dd'))[0]).toBe('10');
		})
	));

test('a person who may not open rooms gets no preview and asks for none', () =>
	run(
		Effect.gen(function* () {
			const session = yield* open(MEMBER);
			yield* point(session, { name: '' });
			yield* session.expect(card).toBeAbsent();
			yield* point(session);
			yield* session.expect(card).toBeAbsent();
			expect(session.inputs('RoomDetails')).toEqual([]);
		})
	));

test.each([
	['gone', { id: 'gone', name: 'Old Studio' }],
	['out of sight', { resource: 'Repairs', id: internal?.id ?? '', name: '' }]
])('a record that is %s has no preview and no error', (_, related) =>
	run(
		Effect.gen(function* () {
			const session = yield* open(RECEPTION);
			yield* point(session, related);
			yield* session.answered;
			yield* session.expect(card).toBeAbsent();
			yield* session.expect(HtmlLocator.role('alert')).toBeAbsent();
			yield* point(session);
			yield* session.expect(card).toExist();
		})
	)
);

test('a name out of sight opens no card before its answer', () =>
	run(
		Effect.gen(function* () {
			const session = yield* open(OFFICE, true);
			yield* point(session, { name: '' });
			yield* session.expect(card).toBeAbsent();
			yield* session.answered;
			expect(texts(session, inCard('p'))).toEqual([ROOM_NAME]);
		})
	));

test('a record that this person has just removed opens no card while its answer is on the way', () =>
	run(
		Effect.gen(function* () {
			const session = yield* open(OFFICE);
			const [gone, stays] = few.bookings as [Booking, Booking];
			yield* session.click(button(`Actions for ${gone.code}`));
			yield* session.click(HtmlLocator.role('menuitem', { name: 'Remove' }));
			yield* session.click(button('Remove booking'));
			yield* session.answered;
			yield* session.hold(['BookingRecord']);
			yield* point(session, { resource: 'Bookings', id: gone.id, name: gone.code });
			yield* session.expect(card).toBeAbsent();
			yield* point(session, { resource: 'Bookings', id: stays.id, name: stays.code });
			expect(texts(session, inCard('p'))).toEqual([stays.code]);
		})
	));
