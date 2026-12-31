import * as Effect from 'effect/Effect';
import * as KeyValueStore from 'effect/persistence/KeyValueStore';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { OtherTabs } from '#repo/ui/internal';
import { generateFixtures } from './fixtures.ts';
import { pagesWith } from './pages.ts';
import { button, searchField, visit } from './testing/app.ts';
import { startDemo } from './testing/server.ts';

const { set, manifest } = Effect.runSync(generateFixtures(Date.UTC(2027, 0, 4, 12), 1000));
const [COLLEAGUE, RECEPTION] = ['4', '10'];
const CARETAKER = set.persons.find(({ role }) => role === 'caretaker')?.id ?? '';
const START = ['Title', 'Room', 'Due on', 'Cost in coins', 'Trades', 'Parts'];
const HELD = 'Bookings held, last 7 days';
const ROOMS = [
	'Name',
	HELD,
	'Open repairs',
	'Capacity',
	'Intercom',
	'Coins per hour',
	'Type',
	'Longest booking',
	'Status'
];

const shared = Promise.withResolvers<string>();
const over = Promise.withResolvers<void>();
let running: Promise<void>;
beforeAll(() => {
	running = Effect.gen(function* () {
		const { url } = yield* startDemo(set);
		shared.resolve(url);
		yield* Effect.promise(() => over.promise);
	}).pipe(Effect.scoped, Effect.runPromise);
});
afterAll(() => {
	over.resolve();
	return running;
});

type Session = Effect.Success<ReturnType<typeof visit>>;
type Target = Parameters<typeof Locator.inside>[1];

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

const storeWith = (entries: Readonly<Record<string, string>> = {}) =>
	Effect.gen(function* () {
		const store = yield* Effect.provide(KeyValueStore.KeyValueStore, KeyValueStore.layerMemory);
		for (const [key, value] of Object.entries(entries)) yield* store.set(key, value);
		return store;
	});

const openList = Effect.fn(function* (options: NonNullable<Parameters<typeof visit>[1]> = {}) {
	const api = yield* Effect.promise(() => shared.promise);
	const session = yield* visit(api, { url: '/repairs', measured: true, ...options });
	yield* session.answered;
	return session;
});

const press = (session: Session, target: Target) =>
	Effect.andThen(session.click(target), session.answered);
const textsOf = (session: Session, target: Target) => session.root.all(target).map(Locator.textOf);
const columnsIn = (session: Session) =>
	textsOf(session, HtmlLocator.role('columnheader')).filter(
		(title) => title && title !== 'Actions'
	);
const popup = HtmlLocator.role('dialog', { name: 'Columns' });
const inPopup = (target: Target) => Locator.inside(popup, target);
const offeredIn = (session: Session, options: { readonly checked?: boolean } = {}) =>
	textsOf(session, inPopup(Locator.tag('label'))).filter(
		(title) =>
			options.checked === undefined ||
			session.root.all(HtmlLocator.role('checkbox', { name: title, ...options })).length > 0
	);
const toggle = (session: Session, title: string) =>
	press(session, inPopup(HtmlLocator.role('checkbox', { name: title })));
const openColumns = (session: Session) => press(session, button('Columns'));
const pick = (session: Session, size: number) =>
	Effect.gen(function* () {
		yield* session.click(HtmlLocator.role('combobox', { name: 'Rows per page' }));
		yield* press(session, HtmlLocator.role('option', { name: String(size) }));
	});

test('a person adds and hides columns, and the next visit opens with them', () =>
	run(
		Effect.gen(function* () {
			const store = yield* storeWith();
			const session = yield* openList({ store });
			expect(columnsIn(session)).toEqual(START);
			yield* openColumns(session);
			expect(offeredIn(session, { checked: true })).toEqual(START);
			expect(offeredIn(session).slice(START.length)).toEqual([
				'ID',
				'Description',
				'Affects',
				'Tags',
				'Internal',
				'Revision',
				'Archived',
				'Created',
				'Updated',
				'Archived at',
				'Archived by'
			]);
			yield* session.expect(inPopup(Locator.text('Kept in this browser'))).toExist();
			session.inputs('');
			yield* toggle(session, 'Tags');
			yield* toggle(session, 'Room');
			const chosen = ['Title', 'Due on', 'Cost in coins', 'Trades', 'Parts', 'Tags'];
			expect(columnsIn(session)).toEqual(chosen);
			expect(session.inputs('RepairPage')).toEqual([]);

			const again = yield* openList({ store });
			expect(columnsIn(again)).toEqual(chosen);
			const colleague = yield* openList({ store, person: COLLEAGUE });
			expect(columnsIn(colleague)).toEqual(START);

			yield* openColumns(again);
			yield* press(again, inPopup(button('Reset')));
			expect(columnsIn(again)).toEqual(START);
			expect(yield* store.get('1/columns.Repairs')).toBeUndefined();
		})
	));

test('the title always shows', () =>
	run(
		Effect.gen(function* () {
			const store = yield* storeWith({ '1/columns.Repairs': '{"title":false}' });
			const session = yield* openList({ store });
			expect(columnsIn(session)).toEqual(START);
			yield* openColumns(session);
			const title = inPopup(HtmlLocator.role('checkbox', { name: 'Title' }));
			yield* session.expect(title).toHaveAttribute('aria-readonly', 'true');
			yield* session.expect(inPopup(Locator.text('Always shown'))).toHaveCount(1);
			yield* toggle(session, 'Title');
			expect(columnsIn(session)).toEqual(START);
		})
	));

test('the store keeps what a person changed and forgets a column that is gone', () =>
	run(
		Effect.gen(function* () {
			const store = yield* storeWith({ '1/columns.Repairs': '{"gone":true,"roomId":false}' });
			const session = yield* openList({ store });
			yield* openColumns(session);
			yield* toggle(session, 'Tags');
			yield* toggle(session, 'Parts');
			yield* toggle(session, 'Parts');
			const kept = yield* store.get('1/columns.Repairs');
			expect(JSON.parse(kept ?? '')).toEqual({ roomId: false, tags: true });
		})
	));

test('a person hides the days of a metric like a column, and hidden days ask the server for nothing', () =>
	run(
		Effect.gen(function* () {
			const store = yield* storeWith();
			const session = yield* openList({ url: '/rooms', store });
			expect(session.inputs('BookingTally')).toHaveLength(1);
			yield* openColumns(session);
			expect(offeredIn(session, { checked: true })).toEqual(ROOMS);
			yield* toggle(session, HELD);
			const others = ROOMS.filter((title) => title !== HELD);
			expect(columnsIn(session)).toEqual(others);
			yield* press(session, button('Go to next page'));
			yield* session.wait('10 minutes');
			yield* session.answered;
			expect(session.inputs('BookingTally')).toEqual([]);

			const again = yield* openList({ url: '/rooms', store });
			expect(columnsIn(again)).toEqual(others);
			expect(again.inputs('BookingTally')).toEqual([]);
			yield* openColumns(again);
			expect(offeredIn(again, { checked: true })).toEqual(others);
			yield* toggle(again, HELD);
			expect(columnsIn(again)).toEqual(ROOMS);
			expect(again.inputs('BookingTally')).toHaveLength(1);
			expect(again.rows()[0]).toMatch(/\d bookings? in 7 days/);
		})
	));

test('the store forgets a metric that is gone, and keeps one that this person may not see today', () =>
	run(
		Effect.gen(function* () {
			const kept = '{"card Gone":false,"card Lost":true,"card Held":false}';
			const store = yield* storeWith({
				'1/columns.Rooms': kept,
				[`${CARETAKER}/columns.Rooms`]: kept
			});
			for (const person of ['1', CARETAKER]) {
				const session = yield* openList({ url: '/rooms', store, person });
				const start = columnsIn(session);
				expect(start.slice(0, 2)).toEqual(['Name', 'Open repairs']);
				expect(ROOMS).toEqual(expect.arrayContaining(start));
				yield* openColumns(session);
				expect(offeredIn(session).includes(HELD)).toBe(person === '1');
				yield* toggle(session, 'Capacity');
				const now = yield* store.get(`${person}/columns.Rooms`);
				expect(JSON.parse(now ?? '')).toEqual({ 'card Held': false, capacity: false });
			}
		})
	));

test.each([
	'',
	'nonsense',
	'null',
	'7',
	'[true,"roomId"]',
	'{"roomId":"no","tags":1,"cost":null}',
	'{"gone":true,"__proto__":true,"toString":true,"constructor":true}'
])('a list opens as the developer named it when the store holds %s', (text) =>
	run(
		Effect.gen(function* () {
			const store = yield* storeWith({
				'1/columns.Repairs': text,
				'1/page-size.Repairs': text,
				'1/columns.': text
			});
			const session = yield* openList({ store });
			expect(columnsIn(session)).toEqual(START);
			expect(session.rows()).toHaveLength(25);
		})
	)
);

test('a field that a person may not see is absent, also when the store names it', () =>
	run(
		Effect.gen(function* () {
			const store = yield* storeWith({ '10/columns.Rooms': '{"rate":true,"notes":true}' });
			const office = yield* openList({ url: '/rooms' });
			expect(columnsIn(office)).toEqual(ROOMS);
			const session = yield* openList({ url: '/rooms', person: RECEPTION, store });
			const seen = ROOMS.filter((title) => title !== 'Coins per hour');
			expect(columnsIn(session)).toEqual([...seen, 'Notes']);
			yield* openColumns(session);
			expect(offeredIn(session)).toContain('Notes');
			expect(offeredIn(session)).not.toContain('Coins per hour');
		})
	));

test('a browser that refuses to store keeps the choice until the page is left', () =>
	run(
		Effect.gen(function* () {
			const memory = yield* storeWith();
			const refuse = Effect.fail(
				new KeyValueStore.KeyValueStoreError({ message: 'The store is full', method: 'set' })
			);
			const store = {
				...memory,
				keys: refuse,
				set: (key: string, value: string | Uint8Array) =>
					key.startsWith('1/') ? refuse : memory.set(key, value)
			};
			const session = yield* openList({ store });
			yield* openColumns(session);
			yield* toggle(session, 'Room');
			yield* pick(session, 50);
			yield* session.follow('/bookings');
			yield* session.answered;
			yield* session.follow('/repairs');
			yield* session.answered;
			expect(columnsIn(session)).toEqual(START.filter((title) => title !== 'Room'));
			expect(session.rows()).toHaveLength(50);
		})
	));

test('a choice in one tab reaches another with its next visit, and each keeps the choice of the other', () =>
	run(
		Effect.gen(function* () {
			const store = yield* storeWith();
			const [one, other] = [yield* openList({ store }), yield* openList({ store })];
			yield* openColumns(one);
			yield* toggle(one, 'Room');
			yield* other.play.mounted(OtherTabs, { 'columns.Repairs': { roomId: false } });
			yield* other.answered;
			expect(columnsIn(other)).toEqual(START);

			yield* openColumns(other);
			yield* toggle(other, 'Tags');
			expect(columnsIn(other)).toEqual([...START, 'Tags']);
			yield* other.follow('/bookings');
			yield* other.answered;
			yield* other.follow('/repairs');
			yield* other.answered;
			const both = [...START.filter((title) => title !== 'Room'), 'Tags'];
			expect(columnsIn(other)).toEqual(both);
			expect(columnsIn(yield* openList({ store }))).toEqual(both);
		})
	));

test('a list opens with the last page size, and asks for its rows once', () =>
	run(
		Effect.gen(function* () {
			const store = yield* storeWith();
			const session = yield* openList({ store });
			yield* pick(session, 50);
			expect(session.rows()).toHaveLength(50);
			expect(session.history.current().url).toBe('/repairs');
			yield* session.follow('/bookings');
			yield* session.answered;
			expect(session.rows()).toHaveLength(25);
			yield* session.follow('/repairs');
			yield* session.answered;
			expect(session.rows()).toHaveLength(50);

			const again = yield* openList({ store });
			expect(again.rows()).toHaveLength(50);
			const first = again.inputs('RepairPage').filter(({ after }) => after === null);
			expect(first.map(({ take }) => take)).toEqual([50]);
			const colleague = yield* openList({ store, person: COLLEAGUE });
			expect(colleague.rows()).toHaveLength(25);
		})
	));

test('a sent page opens the same rows for a person with another page size', () =>
	run(
		Effect.gen(function* () {
			const mine = yield* storeWith({ '1/page-size.Bookings': '50' });
			const theirs = yield* storeWith({ '4/page-size.Bookings': '100' });
			for (const [store, size] of [
				[mine, 50],
				[yield* storeWith(), 25]
			] as const) {
				const sender = yield* openList({ url: '/bookings', store });
				yield* press(sender, button('Go to next page'));
				const { url } = sender.history.current();
				expect(url).toContain(`page_size=${size}`);
				expect(sender.codes()).toHaveLength(size);
				const receiver = yield* openList({ url, store: theirs, person: COLLEAGUE });
				expect(receiver.codes()).toEqual(sender.codes());
				yield* press(receiver, button('Go to first page'));
				expect(receiver.codes()).toHaveLength(size);
			}
			const old = yield* openList({ url: '/bookings', store: yield* storeWith() });
			yield* press(old, button('Go to next page'));
			const url = old.history.current().url.replace('page_size=25&', '');
			expect(url).not.toContain('page_size');
			const receiver = yield* openList({ url, store: theirs, person: COLLEAGUE });
			expect(receiver.codes()).toEqual(old.codes());
		})
	));

test('an address with a page size keeps it, and a new choice takes its place', () =>
	run(
		Effect.gen(function* () {
			const store = yield* storeWith({ '1/page-size.Bookings': '100' });
			const session = yield* openList({ url: '/bookings?page_size=25', store });
			expect(session.codes()).toHaveLength(25);
			yield* session.type(searchField, 'studio');
			yield* session.wait('300 millis');
			yield* session.answered;
			expect(session.history.current().url).toBe('/bookings?search=studio&page_size=25');
			yield* pick(session, 50);
			expect(session.history.current().url).toBe('/bookings?search=studio');
			expect(session.codes()).toHaveLength(50);
			expect(yield* store.get('1/page-size.Bookings')).toBe('50');
		})
	));

test('a list within a record opens as the developer named it and has no button', () =>
	run(
		Effect.gen(function* () {
			const url = `/rooms/${manifest.R4.roomId}`;
			const choice = {
				'1/columns.Bookings': '{"start":false,"id":true}',
				'1/page-size.Bookings': '100'
			};
			const plain = yield* openList({ url });
			const session = yield* openList({ url, store: yield* storeWith(choice) });
			expect(columnsIn(session)).toEqual(columnsIn(plain));
			expect(session.rows()).toEqual(plain.rows());
			yield* session.expect(button('Columns')).toBeAbsent();
			const list = yield* openList({ url: '/bookings', store: yield* storeWith(choice) });
			expect(columnsIn(list)).not.toEqual(START);
			expect(list.codes()).toHaveLength(100);
		})
	));

test('two lenses and their list each keep their own columns and page size', () =>
	run(
		Effect.gen(function* () {
			const store = yield* storeWith();
			const lists = [
				{ url: '/repairs', start: START, adds: 'Tags', size: undefined },
				{
					url: '/overdue',
					start: ['Title', 'Due on', 'Room', 'Cost in coins'],
					adds: 'Internal',
					size: 50
				},
				{
					url: '/archived-by-me',
					start: ['Title', 'Room', 'Archived at'],
					adds: 'Trades',
					size: 100
				}
			];
			for (const { url, start, adds, size } of lists) {
				const session = yield* openList({ url, store });
				expect(columnsIn(session)).toEqual(start);
				yield* openColumns(session);
				yield* toggle(session, adds);
				if (size) yield* pick(session, size);
			}
			for (const { url, start, adds, size = 25 } of lists) {
				const session = yield* openList({ url, store });
				expect(columnsIn(session)).toEqual([...start, adds]);
				const sizes = session.inputs('RepairPage').map(({ take }) => take);
				expect(new Set(sizes)).toEqual(new Set([size]));
			}
		})
	));

test('a cell that the project wrote keeps its look when a person hides and shows its column', () =>
	run(
		Effect.gen(function* () {
			const views = pagesWith({
				Rooms: {
					cells: {
						capacity: (h, { value }) => h.span.children(`${value} seats`),
						notes: (h, { value }) => h.span.children(`${value.length} letters`)
					}
				}
			});
			const session = yield* openList({ url: '/rooms', views });
			expect(session.rows()[0]).toMatch(/\d seats/);
			yield* openColumns(session);
			yield* toggle(session, 'Capacity');
			expect(session.rows()[0]).not.toMatch(/seats/);
			yield* toggle(session, 'Capacity');
			yield* toggle(session, 'Notes');
			expect(session.rows()[0]).toMatch(/\d seats.*\d letters/);
		})
	));

test('a ticked row stays ticked when the columns change', () =>
	run(
		Effect.gen(function* () {
			const session = yield* openList();
			yield* press(session, HtmlLocator.role('checkbox', { name: 'Select all rows' }));
			yield* openColumns(session);
			yield* toggle(session, 'Room');
			const ticked = Locator.inside(
				Locator.tag('tbody'),
				HtmlLocator.role('checkbox', { checked: true })
			);
			yield* session.expect(ticked).toHaveCount(25);
		})
	));

test('a text of the old website is one line of words in a column that nobody named', () =>
	run(
		Effect.gen(function* () {
			const store = yield* storeWith({ '1/columns.Locations': '{"oldText":true,"doorSign":true}' });
			const session = yield* openList({ url: '/locations', store });
			expect(columnsIn(session)).toEqual([
				'Name',
				'Floor',
				'Contact',
				'Door sign',
				'Text of the old website'
			]);
			expect(session.rows().join('')).not.toMatch(/<\w+/);
		})
	));
