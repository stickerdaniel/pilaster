import * as Effect from 'effect/Effect';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import * as Admin from '#repo/core';
import { fieldTypes } from '#repo/fields';
import { pagesOf } from '#repo/ui';
import { Accounts } from '../accounts/Accounts.ts';
import { holds, MayOpenRooms } from '../acting.ts';
import { Bookings } from '../bookings/Bookings.ts';
import { Checklists } from '../checklists/Checklists.ts';
import { Firms } from '../firms/Firms.ts';
import { Quotes } from '../firms/Quotes.ts';
import { personWith } from '../ChoosePerson.ts';
import { DemoApi } from '../demo.ts';
import { generateFixtures } from '../fixtures.ts';
import { LocationRecord } from '../locations/Locations.ts';
import { Held } from '../overview.ts';
import { DemoSources } from '../pages.ts';
import { Parts } from '../parts/Parts.ts';
import { Records } from '../records.ts';
import { Repairs } from '../repairs/Repairs.ts';
import { button, endingFor, visit } from '../testing/app.ts';
import { bookingsAround, NOON } from '../testing/overview.ts';
import { startDemo } from '../testing/server.ts';
import { Rooms } from './Rooms.ts';

const HOUR = 3_600_000;
const COLUMN = 'Bookings held, last 7 days';
const OFFICE = '1';

const { set } = Effect.runSync(generateFixtures(NOON, 1000));
const { red, blue, ending, bookingsOf } = bookingsAround(set);
const few = {
	...set,
	bookings: bookingsOf([
		ending(-7, { hours: -6 }),
		ending(-6, { hours: -6 }),
		ending(-2, { hours: -6 }),
		ending(-1, { hours: -6 }),
		ending(0, { hours: -18, status: 'declined' }),
		ending(0, { hours: -6 }),
		ending(0, { hours: -1, room: blue }),
		ending(0, { hours: 1 })
	])
};
const caretaker = set.persons.find(({ role }) => role === 'caretaker')?.id ?? '';

beforeEach(() => {
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.setSystemTime(NOON);
});
afterEach(() => {
	Object.assign(Object.getPrototypeOf(Bookings), { access: Bookings.access });
	vi.useRealTimers();
});

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

type Session = Effect.Success<ReturnType<typeof visit>>;

const opens = Effect.fn(function* (
	{ url }: { readonly url: string },
	options: NonNullable<Parameters<typeof visit>[1]> = {}
) {
	const session = yield* visit(url, { url: `/rooms?search=${red.label}`, ...options });
	yield* session.answered;
	return session;
});

const headers = (session: Session) =>
	session.root.all(HtmlLocator.role('columnheader')).map(Locator.textOf);
const readIn = (session: Session, { label }: typeof red) => {
	const cells = session.root.all(HtmlLocator.role('cell')).map(Locator.textOf);
	return cells.slice(cells.indexOf(label ?? '')).find((cell) => cell.includes('in 7 days'));
};
const askedIn = (session: Session) =>
	session.inputs('BookingTally').map(({ each }) => (each as { readonly ids: string[] }).ids);

const FULL = '4 bookings in 7 days, day by day: 1, 0, 0, 0, 1, 1, 1';

test('a row reads out its seven days and their sum, and the list behind it has as many bookings', () =>
	run(
		Effect.gen(function* () {
			const demo = yield* startDemo(few);
			const session = yield* opens(demo, { url: '/rooms' });
			expect(headers(session).slice(0, 4)).toEqual(['', 'Name', 'Open repairs', COLUMN]);
			expect(readIn(session, red)).toBe(FULL);
			expect(readIn(session, blue)).toBe('1 booking in 7 days, day by day: 0, 0, 0, 0, 0, 0, 1');
			const asked = askedIn(session);
			expect(asked).toHaveLength(1);
			expect(asked[0]).toHaveLength(25);
			const list = yield* visit(demo.url, {
				url: `/bookings?status=confirmed&end=last+7+days&roomId=${red.value}`
			});
			yield* list.answered;
			expect(list.rows()).toHaveLength(4);
		})
	));

test('a sorted row keeps its bars until the new answer', () =>
	run(
		Effect.gen(function* () {
			const session = yield* opens(yield* startDemo(few), { url: '/rooms?page_size=100' });
			const [asked = []] = askedIn(session);
			const next = yield* session.delayNext('BookingTally');
			yield* session.click(button('Name'));
			yield* session.until(next.caught);
			yield* session.settled;
			expect(askedIn(session)).toEqual([asked.toReversed()]);
			expect(readIn(session, red)).toBe(FULL);
			yield* next.release;
			yield* session.answered;
			expect(readIn(session, red)).toBe(FULL);
		})
	));

test('the next page asks for the numbers of its own rows', () =>
	run(
		Effect.gen(function* () {
			const session = yield* opens(yield* startDemo(few), { url: '/rooms' });
			const [first = []] = askedIn(session);
			yield* session.click(button('Go to next page'));
			yield* session.answered;
			const [second = [], ...others] = askedIn(session);
			expect(others).toEqual([]);
			expect(second).toHaveLength(set.rooms.length - 25);
			expect(second.filter((id) => first.includes(id))).toEqual([]);
		})
	));

test('a booking that ends moves the bars on without a visit', () =>
	run(
		Effect.gen(function* () {
			const session = yield* opens(yield* startDemo(few));
			vi.setSystemTime(NOON + 2 * HOUR);
			yield* session.wait('10 minutes');
			yield* session.answered;
			expect(readIn(session, red)).toBe('5 bookings in 7 days, day by day: 1, 0, 0, 0, 1, 1, 2');
		})
	));

test('a failed answer leaves the rows alone, and the column says so once and asks again', () =>
	run(
		Effect.gen(function* () {
			let fails = true;
			const answered = (body: string, tag: string) =>
				fails && tag === 'BookingTally' ? body.replace(/"each":\[.*?\]\}\],?/, '') : body;
			const session = yield* opens(yield* startDemo(few), { url: '/rooms', changed: { answered } });
			expect(session.rows()).toHaveLength(25);
			expect(headers(session)[3]).toBe(`${COLUMN}Did not arriveTry again`);
			expect(session.root.all(button('Try again'))).toHaveLength(1);
			expect(session.rows().join()).not.toContain('in 7 days');
			fails = false;
			yield* session.click(button('Try again'));
			yield* session.answered;
			expect(headers(session)[3]).toBe(COLUMN);
			expect(readIn(session, red)).toBe(FULL);
		})
	));

test('a person without the right to the bookings has no column and asks for none', () =>
	run(
		Effect.gen(function* () {
			const session = yield* opens(yield* startDemo(few), { person: caretaker });
			expect(headers(session)).toContain('Capacity');
			expect(headers(session)).not.toContain(COLUMN);
			expect(askedIn(session)).toEqual([]);
		})
	));

test('a right to the bookings that ends while the list is open takes the column away', () =>
	run(
		Effect.gen(function* () {
			const rights = endingFor('BookingTally');
			const session = yield* opens(yield* startDemo(few), { url: '/rooms', changed: rights });
			expect(headers(session)).toContain(COLUMN);
			rights.end();
			yield* session.wait('1 minute');
			yield* session.wait('5 seconds');
			yield* session.answered;
			expect(session.rows()).toHaveLength(25);
			expect(headers(session)).toContain('Capacity');
			expect(headers(session).join()).not.toMatch(/last 7 days|Did not arrive/);
		})
	));

test('a relation that is hidden from a person takes the column away', () =>
	run(
		Effect.gen(function* () {
			const hidden = ({ person }: { readonly person: { readonly id: string } }) =>
				person.id !== OFFICE;
			Object.assign(Object.getPrototypeOf(Bookings), { access: { roomId: { hidden } } });
			const demo = yield* startDemo(few);
			expect(headers(yield* opens(demo))).toContain(COLUMN);
			const session = yield* opens(demo, { person: '10' });
			expect(headers(session)).toContain('Capacity');
			expect(headers(session)).not.toContain(COLUMN);
			expect(askedIn(session)).toEqual([]);
		})
	));

class Places extends Records.Resource('Locations', {
	from: LocationRecord,
	right: MayOpenRooms,
	title: 'name',
	lists: [{ of: () => Rooms, through: 'locationId' }]
}) {}
class PlacesAdmin extends Admin.Panel('PlacesAdmin', {
	serves: DemoApi,
	resources: [Bookings, Rooms, Repairs, Parts, Accounts, Checklists, Firms, Quotes, Places],
	cards: [{ inRowsOf: Rooms, through: 'roomId', metrics: [Held] }]
}) {}
const placesPages = pagesOf(PlacesAdmin, {
	title: 'Places',
	fieldTypes,
	sources: DemoSources,
	person: personWith,
	holds,
	account: ({ name }) => ({ name, detail: '' })
});

test('a list of five rows within a record has the column too', () =>
	run(
		Effect.gen(function* () {
			const [place] = set.locations;
			const rooms = set.rooms.map((room, index) =>
				index < 8 ? { ...room, locationId: place?.id ?? null } : room
			);
			const { url } = yield* startDemo({ ...few, rooms });
			const session = yield* opens({ url }, { url: `/locations/${place?.id}`, views: placesPages });
			const [asked = []] = askedIn(session);
			expect(asked).toHaveLength(5);
			expect(headers(session)).toContain(COLUMN);
			expect(readIn(session, red) ?? readIn(session, blue)).toMatch(/^[14] bookings? in 7 days/);
		})
	));
