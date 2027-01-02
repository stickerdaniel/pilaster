import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { afterEach, expect, test } from 'vitest';
import * as Admin from '#repo/core';
import { routesOf } from '../../../../packages/ui/src/pages/routes.ts';
import { MayOpenRooms } from '../acting.ts';
import { generateFixtures } from '../fixtures.ts';
import { pagesWith } from '../pages.ts';
import { Records } from '../records.ts';
import { button, surface, visit } from '../testing/app.ts';
import { startDemo } from '../testing/server.ts';
import { RepairRecord } from './repair.ts';
import { Repairs } from './Repairs.ts';

const DAY = 24 * 3_600_000;
const RECEPTION = '10';
const LATE = 31;
const { set } = Effect.runSync(generateFixtures(Date.UTC(2027, 0, 4, 12), 1000));
const [first] = set.repairs as [(typeof set.repairs)[number]];
const dayIn = (days: number) => new Date(Date.now() + days * DAY).toISOString().slice(0, 10);
const plain = { ...first, cost: 20, internal: false, archived: false, revision: 1 };
const late = Array.from({ length: LATE }, (_, index) => ({
	...plain,
	id: `late-${index}`,
	title: `Late ${String(index).padStart(2, '0')}`,
	due: dayIn(index - 60)
}));
const few = {
	...set,
	bookings: set.bookings.slice(0, 8),
	repairs: [
		...late,
		{ ...plain, id: 'soon', title: 'Soon', due: dayIn(30) },
		{ ...plain, id: 'never', title: 'Never', due: null },
		{ ...plain, id: 'old', title: 'Old', due: dayIn(-90), archived: true, revision: 2 }
	]
};
const one = { ...few, repairs: [...late.slice(0, 1), ...few.repairs.slice(LATE)] };

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

type Session = Effect.Success<ReturnType<typeof visit>>;
type Target = Parameters<typeof Locator.inside>[1];

const { inMenu, access, sorts, sort, lenses } = Repairs;
const define = (changes: object) => Object.assign(Object.getPrototypeOf(Repairs), changes);
afterEach(() => void define({ inMenu, access, sorts, sort, lenses }));

const heading = HtmlLocator.role('heading', { level: 1 });
const shown = (text: string) => Locator.text(text, { exact: false });
const link = (name: string) => HtmlLocator.role('link', { name });
const area = (name: string) => HtmlLocator.role('navigation', { name });
const press = (session: Session, target: Target) =>
	Effect.andThen(session.click(target), session.answered);
const textsOf = (session: Session, target: Locator.Locator) =>
	session.root.all(target).map(Locator.textOf);
const titlesIn = (session: Session) =>
	textsOf(session, Locator.inside(Locator.tag('tbody'), HtmlLocator.role('link'))).filter(
		(text) => !text.startsWith('Show all')
	);
const follow = (session: Session, target: Target) =>
	Effect.suspend(() => {
		const [node] = session.root.all(target);
		const href = node && 'attrs' in node ? String(node.attrs?.['href']) : '';
		return Effect.andThen(session.follow(href), session.answered);
	});
const addressOf = (session: Session) => session.history.current().url;
const openList = Effect.fn(function* (url: string, path = '/overdue', person?: string) {
	const session = yield* visit(url, { url: path, ...(person !== undefined && { person }) });
	yield* session.answered;
	return session;
});
const eventually = (session: Session, isTrue: () => boolean) =>
	Effect.gen(function* () {
		for (let left = 40; left > 0 && !isTrue(); left -= 1) {
			yield* Effect.sleep('250 millis');
			yield* session.wait('2 seconds');
			yield* session.answered;
		}
		expect(isTrue()).toBe(true);
	});

test('a lens has its own words, columns and order, and a way to all repairs', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const session = yield* openList(url);
			yield* session.expect(heading).toHaveText('Overdue');
			yield* session.expect(shown('The day that they were due on has passed. ')).toExist();
			expect(textsOf(session, HtmlLocator.role('columnheader'))).toEqual([
				'',
				'Title',
				'Due on',
				'Room',
				'Cost in coins',
				'Actions'
			]);
			yield* session.expect(shown(`${LATE} repairs`)).toExist();
			const ofDay = late.slice(0, 25).map(({ title }) => title);
			expect(titlesIn(session).filter((title) => title.startsWith('Late'))).toEqual(ofDay);
			yield* session.expect(button('New repair')).toBeAbsent();
			const path = (target: Target) => Locator.inside(area('Breadcrumb'), target);
			yield* session.expect(path(link('Repairs'))).toExist();
			yield* session.expect(path(shown('Overdue'))).toExist();

			for (const address of ['cost.asc', 'cost.desc']) {
				yield* press(session, button('Cost in coins'));
				expect(addressOf(session)).toBe(`/overdue?sort=${address}`);
			}
			yield* press(session, button('Cost in coins'));
			expect(addressOf(session)).toBe('/overdue');

			yield* follow(session, link('Show all repairs'));
			expect(addressOf(session)).toBe('/repairs');
			yield* session.expect(heading).toHaveText('Repairs');
			yield* session.expect(shown(`${LATE + 2} repairs`)).toExist();
		})
	));

test('an address of a lens opens the same rows, filters and page in a new window', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const session = yield* openList(url, '/overdue?internal=false');
			yield* press(session, button('Go to next page'));
			const address = addressOf(session);
			expect(address).toContain('internal=false&page=2');
			const second = late.slice(25).map(({ title }) => title);
			const other = yield* openList(url, address);
			for (const page of [session, other]) {
				expect(titlesIn(page).filter((title) => title.startsWith('Late'))).toEqual(second);
				yield* page.expect(shown('Page 2 of 2')).toExist();
			}
		})
	));

test('the menu holds the lenses of a person under the list, and an address of another is no page', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(one);
			const office = yield* openList(url);
			const lenses = HtmlLocator.role('list', { name: 'Lenses of Repairs' });
			expect(textsOf(office, Locator.inside(lenses, HtmlLocator.role('link')))).toEqual([
				'Overdue 1 waiting',
				'Archived by me'
			]);
			const current = Locator.and(HtmlLocator.role('link'), Locator.attr('aria-current', 'page'));
			expect(textsOf(office, Locator.inside(area('Menu'), current))).toEqual(['Overdue 1 waiting']);

			const reception = yield* openList(url, '/overdue', RECEPTION);
			yield* reception.expect(lenses).toBeAbsent();
			yield* reception.expect(shown('This page does not exist.')).toExist();
			expect(reception.inputs('RepairPage')).toEqual([]);
			const unknown = yield* openList(url, '/overdu', RECEPTION);
			const mainOf = (session: Session) => textsOf(session, HtmlLocator.role('main'));
			expect(mainOf(reception)).toEqual(mainOf(unknown));

			for (const path of ['/repairs', '/overdue', '/repairs', '/archived-by-me']) {
				yield* unknown.follow(path);
				yield* unknown.answered;
				expect(unknown.root.all(shown('This page does not exist.'))).toHaveLength(
					path === '/repairs' ? 0 : 1
				);
			}
		})
	));

test('the way back from a record leads to the lens, at the same place', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const session = yield* openList(url);
			yield* press(session, button('Go to next page'));
			const address = addressOf(session);
			yield* follow(session, link('Late 26'));
			yield* session.expect(heading).toHaveText('Late 26');
			yield* follow(session, Locator.inside(area('Breadcrumb'), link('Overdue')));
			expect(addressOf(session)).toBe(address);
			yield* session.expect(link('Late 26')).toExist();
		})
	));

test('an action on all of a lens takes its name, and the rows that leave it leave the list', () =>
	run(
		Effect.gen(function* () {
			const { url, client } = yield* startDemo(few);
			const session = yield* openList(url);
			yield* press(session, HtmlLocator.role('checkbox', { name: 'Select all rows' }));
			yield* press(session, button(`Actions for ${LATE} selected repairs`));
			expect(textsOf(session, HtmlLocator.role('menuitem'))).toEqual([`Plan ${LATE} repairs`]);
			yield* press(session, HtmlLocator.role('menuitem', { name: `Plan ${LATE} repairs` }));
			yield* session.type(HtmlLocator.label('Due on'), dayIn(20));
			yield* press(session, Locator.inside(surface, button(`Plan ${LATE} repairs`)));
			expect(session.inputs('PlanRepairOnMany')).toMatchObject([
				{ chosen: { search: '', filters: {}, lens: 'Overdue' }, due: dayIn(20) }
			]);
			yield* eventually(session, () => titlesIn(session).length === 0);
			yield* session.expect(shown('No repairs in Overdue. ')).toExist();
			expect(session.root.all(link('Show all repairs'))).toHaveLength(2);
			const never = yield* client.RepairDetails({ id: 'never' });
			expect(never?.record.due).toBeNull();
		})
	));

test('a record that leaves the lens stays open, and its row goes with the next refresh', () =>
	run(
		Effect.gen(function* () {
			const { url, client } = yield* startDemo(few);
			const list = yield* openList(url);
			const page = yield* openList(url);
			yield* follow(page, link('Late 00'));
			yield* list.expect(link('Late 00')).toExist();
			const { commits } = yield* client.PlanRepair({ id: 'late-0', due: dayIn(20) });
			yield* client.RepairCount({ search: '', filters: {} }, { atLeast: commits });
			yield* list.wait('10 minutes');
			yield* list.answered;
			yield* list.expect(link('Late 00')).toBeAbsent();
			yield* list.expect(shown(`${LATE - 1} repairs`)).toExist();
			yield* page.streamed;
			yield* page.expect(heading).toHaveText('Late 00');
			expect(addressOf(page)).toBe('/repairs/late-0');
		})
	));

test('a lens that the server lacks shows its refusal, and a press asks again', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			let lacks = true;
			const asked = (body: string) => (lacks ? body.replace('"Overdue"', '"Lost"') : body);
			const session = yield* visit(url, { url: '/overdue', changed: { asked } });
			yield* session.answered;
			yield* session.expect(shown('The server refuses this list of repairs. ')).toExist();
			expect(session.rows()).toHaveLength(1);
			yield* session.expect(shown(`${LATE} repairs`)).toBeAbsent();
			lacks = false;
			yield* press(session, button('Try again'));
			yield* session.expect(link('Late 00')).toExist();
		})
	));

test('a lens by person holds the repairs that this person archived, and offers to restore them', () =>
	run(
		Effect.gen(function* () {
			const { url, clientOf } = yield* startDemo(few);
			const [ada, bo] = yield* Effect.all([clientOf('2'), clientOf('4')]);
			const { commits } = yield* bo.ArchiveRepair({ id: 'late-2' });
			const sent = yield* Effect.forEach(['late-3', 'late-1'], (id) =>
				Effect.delay(ada.ArchiveRepair({ id }), '5 millis')
			);
			const atLeast = [...commits, ...sent.flatMap((receipt) => receipt.commits)];
			yield* ada.RepairCount({ search: '', filters: {} }, { atLeast });
			const session = yield* openList(url, '/archived-by-me', '2');
			const rows = () => titlesIn(session).filter((title) => title.startsWith('Late'));
			expect(rows()).toEqual(['Late 01', 'Late 03']);
			for (const order of [
				['Late 03', 'Late 01'],
				['Late 01', 'Late 03']
			]) {
				yield* press(session, button('Archived at'));
				expect(rows()).toEqual(order);
			}
			yield* press(session, HtmlLocator.role('checkbox', { name: 'Select all rows' }));
			yield* press(session, button('Actions for 2 selected repairs'));
			expect(textsOf(session, HtmlLocator.role('menuitem'))).toEqual(['Restore 2 repairs']);
			const other = yield* openList(url, '/archived-by-me', '4');
			yield* other.expect(link('Late 02')).toExist();
			yield* other.expect(shown('1 repair')).toExist();
		})
	));

test('a lens that filters by archived has both lists with their numbers, each in its own order', () =>
	run(
		Effect.gen(function* () {
			class Past extends Records.Lens('Past', {
				from: RepairRecord,
				where: ({ now }) => ({ due: { lt: new Date(now).toISOString().slice(0, 10) } }),
				list: ['title', 'due'],
				sort: { by: 'due', descending: true },
				filters: ['archived']
			}) {}
			define({
				access: {
					archivedAt: {
						hidden: ({ person }: { person: { role: string } }) => person.role !== 'office'
					}
				},
				lenses: [Past]
			});
			const { url, client } = yield* startDemo(few);
			yield* client.ArchiveRepair({ id: 'soon' });
			yield* client.ArchiveRepair({ id: 'late-5' });
			const { commits } = yield* client.ArchiveRepair({ id: 'late-3' });
			yield* client.RepairCount({ search: '', filters: {} }, { atLeast: commits });
			const openPast = Effect.fn(function* (person: string) {
				const session = yield* visit(url, { url: '/past', person, views: pagesWith({}) });
				yield* session.answered;
				return session;
			});
			const inBoth = (target: Target) => Locator.inside(area('Past'), target);
			const session = yield* openPast('1');
			const rows = () => titlesIn(session).filter((title) => /^(Late|Old)/.test(title));
			expect(textsOf(session, inBoth(HtmlLocator.role('link')))).toEqual([
				`Active ${LATE - 2}`,
				'Archived 3'
			]);
			expect(rows()[0]).toBe('Late 30');
			yield* press(session, inBoth(link('Archived 3')));
			expect(addressOf(session)).toBe('/past?archived=true');
			expect(rows()).toEqual(['Late 03', 'Late 05', 'Old']);
			const path = () =>
				textsOf(session, Locator.inside(area('Breadcrumb'), HtmlLocator.role('link')));
			expect(path()).toEqual(['Repairs', 'Past']);
			yield* follow(session, link('Late 05'));
			expect(path()).toEqual(['Past', 'Archived']);
			yield* follow(session, Locator.inside(area('Breadcrumb'), link('Archived')));
			expect(addressOf(session)).toBe('/past?archived=true');

			const guest = yield* openPast(RECEPTION);
			yield* press(guest, inBoth(link('Archived 3')));
			yield* guest.expect(link('Late 05')).toExist();
			const orders = new Set(guest.inputs('RepairPage').map(({ sort }) => JSON.stringify(sort)));
			expect([...orders]).toEqual(['{"by":"due","descending":true}']);
		})
	));

test('a lens of archived repairs alone has no links to two lists', () =>
	run(
		Effect.gen(function* () {
			class Gone extends Records.Lens('Gone', {
				from: RepairRecord,
				where: () => ({ archived: true }),
				filters: ['archived']
			}) {}
			define({ lenses: [...lenses, Gone] });
			const { url } = yield* startDemo(few);
			for (const [path, title] of [
				['/archived-by-me', 'Archived by me'],
				['/gone', 'Gone']
			] as const) {
				const session = yield* visit(url, { url: path, views: pagesWith({}) });
				yield* session.answered;
				yield* session.expect(heading).toHaveText(title);
				yield* session.expect(area(title)).toBeAbsent();
			}
		})
	));

test('a list outside the menu offers its lenses beside its title', () =>
	run(
		Effect.gen(function* () {
			define({ inMenu: false });
			const { url } = yield* startDemo(one);
			const session = yield* openList(url, '/repairs');
			yield* session.click(button('Lenses, 1 waiting'));
			expect(textsOf(session, HtmlLocator.role('menuitem'))).toEqual([
				'Overdue 1',
				'Archived by me'
			]);
			yield* follow(session, HtmlLocator.role('menuitem', { name: /^Overdue/ }));
			const reception = yield* openList(url, '/repairs', RECEPTION);
			yield* reception.expect(heading).toHaveText('Repairs');
			yield* reception.expect(button('Lenses')).toBeAbsent();
		})
	));

test.each([
	['in Berlin after midnight', '2026-12-28T23:30:00Z', '2026-12-29'],
	['in Berlin before midnight', '2026-12-28T22:30:00Z', '2026-12-28'],
	['in Berlin before midnight in summer', '2026-07-01T21:59:00Z', '2026-07-01'],
	['in Berlin after midnight in summer', '2026-07-01T22:00:00Z', '2026-07-02']
])('a repair is overdue from the day of the house on, %s', (_, moment, day) => {
	const [overdue] = Repairs.lenses;
	const asked = { person: undefined as never, now: Date.parse(moment) };
	expect(overdue?.where(asked)).toEqual({ due: { lt: day } });
});

test('a lens whose own order is closed to its person while it is open leaves a page and the menu', () =>
	run(
		Effect.gen(function* () {
			let isClosed = false;
			class Priced extends Records.Lens('Priced', {
				from: RepairRecord,
				where: () => ({ internal: false }),
				list: ['title', 'cost'],
				sort: { by: 'cost' }
			}) {}
			define({ access: { cost: { hidden: () => isClosed } }, sorts: ['due'], lenses: [Priced] });
			const { url } = yield* startDemo(few);
			const session = yield* visit(url, { url: '/priced', views: pagesWith({}) });
			yield* session.answered;
			yield* session.expect(link('Late 00')).toExist();
			isClosed = true;
			yield* press(session, button('Cost in coins'));
			yield* session.expect(shown('This page does not exist.')).toExist();
			const inMenuNow = () =>
				textsOf(session, Locator.inside(area('Menu'), HtmlLocator.role('link')));
			expect(inMenuNow()).toContain('Repairs');
			expect(inMenuNow()).not.toContain('Priced');
			yield* follow(session, Locator.inside(area('Menu'), link('Repairs')));
			yield* session.expect(heading).toHaveText('Repairs');
			yield* session.expect(link('Late 00')).toExist();
			yield* session.follow('/priced');
			yield* session.answered;
			yield* session.expect(shown('This page does not exist.')).toExist();
			expect(inMenuNow()).toContain('Repairs');
		})
	));

test.each([
	['the first one that its person may see', false],
	['the one of its resource, or the first one when that is hidden', true]
])('a lens without an order of its own takes %s', (_, descending) =>
	run(
		Effect.gen(function* () {
			class Open extends Records.Lens('Open', {
				from: RepairRecord,
				where: () => ({ internal: false }),
				list: ['title', 'trades']
			}) {}
			define({
				access: {
					cost: { hidden: ({ person }: { person: { role: string } }) => person.role !== 'office' }
				},
				sorts: ['cost', 'title'],
				...(descending && { sort: { by: 'cost', descending } }),
				lenses: [Open]
			});
			const { url } = yield* startDemo(few);
			const sortFor = Effect.fn(function* (person: string) {
				const session = yield* visit(url, { url: '/open', person, views: pagesWith({}) });
				yield* session.answered;
				yield* session.expect(heading).toHaveText('Open');
				yield* session.expect(shown(`${LATE + 2} repairs`)).toExist();
				return new Set(session.inputs('RepairPage').map(({ sort }) => JSON.stringify(sort)));
			});
			expect([...(yield* sortFor('2'))]).toEqual([JSON.stringify({ by: 'cost', descending })]);
			expect([...(yield* sortFor(RECEPTION))]).toEqual(['{"by":"title","descending":false}']);
		})
	)
);

test('a lens with the address of a resource stops the start', () => {
	const Note = Schema.Struct({ id: Schema.String, text: Schema.String });
	class NoteRecord extends Records.Aggregate('Note', {
		schema: Note,
		right: MayOpenRooms
	}) {}
	const options = { from: NoteRecord, right: MayOpenRooms, title: 'text' } as const;
	class Notes extends Records.Lens('Notes', { from: NoteRecord, where: () => ({}) }) {}
	class Papers extends Records.Resource('Papers', { ...options, lenses: [Notes] }) {}
	const { reads } = Papers;
	const Other = Admin.Resource('Notes', {
		schema: NoteRecord.schema,
		title: 'text',
		right: MayOpenRooms,
		reads
	});
	const desk = {
		resources: [Papers, Other],
		dashboards: [],
		pages: []
	} as unknown as Admin.AnyPanel;
	expect(() => routesOf(desk)).toThrow(
		'The resource Notes and the lens Notes have the address /notes. Rename one.'
	);
});
