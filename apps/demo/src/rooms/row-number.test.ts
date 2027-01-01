import * as Effect from 'effect/Effect';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { afterEach, expect, test } from 'vitest';
import * as Admin from '#repo/core';
import { fieldTypes } from '#repo/fields';
import { pagesOf } from '#repo/ui';
import { Accounts } from '../accounts/Accounts.ts';
import { holds, MayOpenRooms } from '../acting.ts';
import { Bookings } from '../bookings/Bookings.ts';
import { Checklists } from '../checklists/Checklists.ts';
import { personWith } from '../ChoosePerson.ts';
import { DemoApi } from '../demo.ts';
import { Firms } from '../firms/Firms.ts';
import { Quotes } from '../firms/Quotes.ts';
import { generateFixtures } from '../fixtures.ts';
import { LocationRecord } from '../locations/Locations.ts';
import { OpenRepairs, RepairCost } from '../overview.ts';
import { DemoSources } from '../pages.ts';
import { Parts } from '../parts/Parts.ts';
import { Records } from '../records.ts';
import { Repairs } from '../repairs/Repairs.ts';
import { button, endingFor, visit } from '../testing/app.ts';
import { startDemo } from '../testing/server.ts';
import { Rooms } from './Rooms.ts';

const { set } = Effect.runSync(generateFixtures(Date.UTC(2027, 0, 4, 12), 1000));
type Room = (typeof set.rooms)[number];
const [red, blue, green] = set.rooms as [Room, Room, Room];
const [repair] = set.repairs as [(typeof set.repairs)[number]];
const about = { internal: false, archived: false, cost: 1200, revision: 1 };
const few = {
	...set,
	bookings: set.bookings.slice(0, 8),
	repairs: [
		{ ...about, roomId: red.id },
		{ ...about, roomId: red.id, cost: 34 },
		{ ...about, roomId: red.id, cost: null },
		{ ...about, roomId: red.id, internal: true, cost: 100_000 },
		{ ...about, roomId: blue.id },
		{ ...about, roomId: blue.id, archived: true }
	].map((changes, index) => ({ ...repair, ...changes, id: `r-${index}` }))
};
const OFFICE = '1';
const RECEPTION = '10';
const [COUNT, COST, HAS] = ['Open repairs', 'Coins for repairs', 'Repairs of the office'];

const { access } = Repairs;
afterEach(() => void Object.assign(Object.getPrototypeOf(Repairs), { access }));

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

class Places extends Records.Resource('Locations', {
	from: LocationRecord,
	right: MayOpenRooms,
	title: 'name',
	lists: [{ of: () => Rooms, through: 'locationId' }]
}) {}
class Internal extends Admin.Metric('Internal', {
	of: Repairs,
	title: 'Repairs of the office',
	filters: { internal: [true] }
}) {}
class PlacesAdmin extends Admin.Panel('PlacesAdmin', {
	serves: DemoApi,
	resources: [Bookings, Rooms, Repairs, Parts, Accounts, Checklists, Firms, Quotes, Places],
	cards: [
		{ inRowsOf: Rooms, through: 'roomId', metrics: [OpenRepairs, RepairCost] },
		{ inRowsOf: Rooms, through: 'roomId', metrics: [Internal], as: 'boolean' }
	]
}) {}
class BothAdmin extends Admin.Panel('BothAdmin', {
	serves: DemoApi,
	resources: [Bookings, Rooms, Repairs, Parts, Accounts, Checklists, Firms, Quotes, Places],
	cards: [
		{ inRowsOf: Rooms, through: 'roomId', metrics: [Internal] },
		{ inRowsOf: Rooms, through: 'roomId', metrics: [Internal], as: 'boolean' }
	]
}) {}
const look = {
	title: 'Places',
	fieldTypes,
	sources: DemoSources,
	person: personWith,
	holds,
	account: ({ name }: { readonly name: string }) => ({ name, detail: '' })
};
const views = pagesOf(PlacesAdmin, look);

type Session = Effect.Success<ReturnType<typeof visit>>;

const opens = Effect.fn(function* (
	{ url }: { readonly url: string },
	person: string,
	options: Parameters<typeof visit>[1] = {}
) {
	const session = yield* visit(url, { url: '/rooms?page_size=100', person, views, ...options });
	yield* session.answered;
	return session;
});
const textsOf = (session: Session, role: 'columnheader' | 'cell') =>
	session.root.all(HtmlLocator.role(role)).map(Locator.textOf);
const headers = (session: Session) => textsOf(session, 'columnheader');
const cellsOf = (session: Session, { name }: Room, shown = [COUNT, COST, HAS]) => {
	const [titles, cells] = [headers(session), textsOf(session, 'cell')];
	const start = cells.indexOf(name) - titles.indexOf('Name');
	return shown.map((title) => cells[start + titles.indexOf(title)]);
};

test('a row has the number, the cost and yes or no for the repairs that this person sees in it', () =>
	run(
		Effect.gen(function* () {
			const demo = yield* startDemo(few);
			const office = yield* opens(demo, OFFICE);
			expect(headers(office).slice(0, 5)).toEqual(['', 'Name', COUNT, COST, HAS]);
			expect(cellsOf(office, red)).toEqual(['4', '101,234', 'Yes']);
			expect(cellsOf(office, blue)).toEqual(['1', '1,200', 'No']);
			expect(cellsOf(office, green)).toEqual(['0', '0', 'No']);
			expect(office.inputs('RepairTally')).toHaveLength(3);
			const reception = yield* opens(demo, RECEPTION);
			expect(cellsOf(reception, red)).toEqual(['3', '1,234', 'No']);
			const list = yield* opens(demo, RECEPTION, { url: `/repairs?roomId=${red.id}` });
			expect(list.rows()).toHaveLength(3);
		})
	));

test('one metric stands in a row as a number and as yes or no, and a person hides one of them', () =>
	run(
		Effect.gen(function* () {
			const both = [HAS, `${HAS}, yes or no`];
			const demo = yield* startDemo(few);
			const session = yield* opens(demo, OFFICE, {
				views: pagesOf(BothAdmin, look),
				measured: true
			});
			expect(headers(session).slice(1, 4)).toEqual(['Name', ...both]);
			expect(cellsOf(session, red, both)).toEqual(['1', 'Yes']);
			expect(cellsOf(session, blue, both)).toEqual(['0', 'No']);
			yield* session.click(button('Columns'));
			yield* session.answered;
			yield* session.click(HtmlLocator.label(HAS));
			yield* session.answered;
			expect(headers(session)).not.toContain(HAS);
			expect(cellsOf(session, red, [`${HAS}, yes or no`])).toEqual(['Yes']);
		})
	));

test('a hidden cost takes its column away and leaves the number', () =>
	run(
		Effect.gen(function* () {
			const hidden = ({ person }: { readonly person: { readonly id: string } }) =>
				person.id !== OFFICE;
			Object.assign(Object.getPrototypeOf(Repairs), { access: { cost: { hidden } } });
			const demo = yield* startDemo(few);
			expect(headers(yield* opens(demo, OFFICE))).toContain(COST);
			const session = yield* opens(demo, RECEPTION);
			expect(headers(session)).toContain(COUNT);
			expect(headers(session)).not.toContain(COST);
			expect(session.inputs('RepairTally').filter(({ sum }) => sum !== undefined)).toEqual([]);
		})
	));

test('a number that did not arrive leaves the rows alone, and its column asks again', () =>
	run(
		Effect.gen(function* () {
			let fails = true;
			const answered = (body: string, tag: string) => {
				if (!fails || tag !== 'RepairTally') return body;
				fails = false;
				return body.replace(/"each":\[.*?\]\}\],?/, '');
			};
			const session = yield* opens(yield* startDemo(few), OFFICE, { changed: { answered } });
			expect(session.rows()).toHaveLength(set.rooms.length);
			expect(headers(session).slice(2, 4)).toEqual([`${COUNT}Did not arriveTry again`, COST]);
			yield* session.click(button('Try again'));
			yield* session.answered;
			expect(headers(session)[2]).toBe(COUNT);
			expect(cellsOf(session, red)[0]).toBe('4');
		})
	));

test('a right that ends while the list is open takes the columns away and leaves the rows', () =>
	run(
		Effect.gen(function* () {
			const rights = endingFor('RepairTally');
			const session = yield* opens(yield* startDemo(few), OFFICE, { changed: rights });
			expect(headers(session)).toEqual(expect.arrayContaining([COUNT, COST, HAS]));
			rights.end();
			yield* session.wait('1 minute');
			yield* session.wait('5 seconds');
			yield* session.answered;
			expect(session.rows()).toHaveLength(set.rooms.length);
			expect(headers(session).slice(0, 2)).toEqual(['', 'Name']);
			expect(headers(session).join()).not.toMatch(/epairs|Did not arrive/);
		})
	));

test('a list within a record has the number of its own rows', () =>
	run(
		Effect.gen(function* () {
			const [place] = set.locations;
			const rooms = set.rooms.map((room) => ({
				...room,
				locationId: room.id === red.id ? (place?.id ?? null) : null
			}));
			const session = yield* opens(yield* startDemo({ ...few, rooms }), OFFICE, {
				url: `/locations/${place?.id}`
			});
			expect(cellsOf(session, red)[0]).toBe('4');
			expect(session.inputs('RepairTally').map(({ each }) => each)).toEqual(
				Array(3).fill({ through: 'roomId', ids: [red.id] })
			);
		})
	));
