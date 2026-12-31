import * as Effect from 'effect/Effect';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { afterEach, expect, test } from 'vitest';
import * as Admin from '#repo/core';
import { fieldTypes } from '#repo/fields';
import { pagesOf } from '#repo/ui';
import { holds } from './acting.ts';
import { DemoAdmin } from './admin.ts';
import { personWith } from './ChoosePerson.ts';
import { DemoApi } from './demo.ts';
import { generateFixtures } from './fixtures.ts';
import { OpenRepairs } from './overview.ts';
import { DemoSources } from './pages.ts';
import { Overdue, Repairs } from './repairs/Repairs.ts';
import { button, visit } from './testing/app.ts';
import { startDemo } from './testing/server.ts';

const DAY = 24 * 3_600_000;
const [OFFICE, RECEPTION] = ['1', '10'];
const { set } = Effect.runSync(generateFixtures(Date.UTC(2027, 0, 4, 12), 1000));
const [first] = set.repairs as [(typeof set.repairs)[number]];
const repairsOf = (count: number, ofFirst: object) => ({
	...set,
	bookings: set.bookings.slice(0, 8),
	repairs: Array.from({ length: count }, (_, index) => ({
		...first,
		id: `late-${index}`,
		title: `Late ${index}`,
		due: new Date(Date.now() + (index - 60) * DAY).toISOString().slice(0, 10),
		cost: 20,
		internal: false,
		archived: false,
		revision: 1,
		...(index === 0 && ofFirst)
	}))
});

const { right } = Overdue;
const setRight = (next: typeof right) =>
	Object.assign(Object.getPrototypeOf(Overdue), { right: next });
afterEach(() => setRight(right));

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

const opens = Effect.fn(function* (count: number, person?: string, ofFirst: object = {}) {
	const demo = yield* startDemo(repairsOf(count, ofFirst));
	const session = yield* visit(demo.url, { url: '/', ...(person !== undefined && { person }) });
	yield* session.answered;
	return { demo, session };
});
type Session = Effect.Success<ReturnType<typeof opens>>['session'];

const CARD = HtmlLocator.role('region', { name: 'Overdue' });
const inCard = (target: Parameters<typeof Locator.inside>[1]) => Locator.inside(CARD, target);
const link = (name: string | RegExp) => inCard(HtmlLocator.role('link', { name }));
const rowsIn = (session: Session) =>
	session.root
		.all(inCard(HtmlLocator.role('link')))
		.map(Locator.textOf)
		.filter((text) => text.startsWith('Late'))
		.map((text) => text.slice(0, 'Late 0'.length));
const hrefOf = (session: Session, name: string | RegExp) => {
	const [node] = session.root.all(link(name));
	return node && 'attrs' in node ? String(node.attrs?.['href']) : '';
};

test('the dashboard shows the first five records of a lens, and opens them and the rest', () =>
	run(
		Effect.gen(function* () {
			const { session } = yield* opens(7);
			expect(rowsIn(session)).toEqual(['Late 0', 'Late 1', 'Late 2', 'Late 3', 'Late 4']);
			yield* session.expect(inCard(Locator.text('repairs'))).toExist();
			expect(hrefOf(session, 'Show all 7')).toBe('/overdue');
			yield* session.follow(hrefOf(session, /^Late 2/));
			yield* session.answered;
			yield* session.expect(HtmlLocator.role('heading', { level: 1 })).toHaveText('Late 2');
		})
	));

test('five records or fewer need no link to the rest, and none says so', () =>
	run(
		Effect.gen(function* () {
			const { session } = yield* opens(5);
			expect(rowsIn(session)).toHaveLength(5);
			yield* session.expect(link(/^Show all/)).toBeAbsent();
			const { session: empty } = yield* opens(0);
			yield* empty.expect(inCard(Locator.text('No repairs'))).toExist();
		})
	));

test('a person without the right to the lens gets neither the card nor its name', () =>
	run(
		Effect.gen(function* () {
			const { demo, session } = yield* opens(7, RECEPTION);
			yield* session.expect(HtmlLocator.role('heading', { level: 1 })).toHaveText('Dashboard');
			yield* session.expect(CARD).toBeAbsent();
			const bodies = demo.traffic.map(({ asked, answered }) => asked + answered).join('\n');
			expect(bodies).toContain('BookingTally');
			expect(bodies).not.toContain('Overdue');
		})
	));

test('a dashboard of short lists alone is absent for a person without the right', () =>
	run(
		Effect.gen(function* () {
			const views = pagesOf(
				class extends Admin.Panel('TestAdmin', {
					serves: DemoApi,
					resources: DemoAdmin.resources,
					dashboards: [
						class extends Admin.Dashboard('Figures', { metrics: [OpenRepairs] }) {},
						class extends Admin.Dashboard('Late', { metrics: [], lists: [Overdue] }) {}
					]
				}) {},
				{
					title: 'Test',
					fieldTypes,
					sources: DemoSources,
					person: personWith,
					holds,
					account: ({ name }) => ({ name, detail: '' })
				}
			);
			const demo = yield* startDemo(repairsOf(1, {}));
			const tabsFor = (person: string) =>
				Effect.gen(function* () {
					const session = yield* visit(demo.url, { url: '/figures', person, views });
					yield* session.answered;
					const tabs = HtmlLocator.role('navigation', { name: 'Dashboards' });
					return session.root
						.all(Locator.inside(tabs, HtmlLocator.role('link')))
						.map((node) => Locator.textOf(node).trim());
				});
			expect(yield* tabsFor(OFFICE)).toEqual(['Figures1', 'Late']);
			expect(yield* tabsFor(RECEPTION)).toEqual([]);
		})
	));

test('a record out of sight is absent from the card, from its number and from the answers', () =>
	run(
		Effect.gen(function* () {
			setRight(undefined);
			const { demo, session } = yield* opens(7, RECEPTION, { title: 'Hidden', internal: true });
			expect(rowsIn(session)).toEqual(['Late 1', 'Late 2', 'Late 3', 'Late 4', 'Late 5']);
			yield* session.expect(link('Show all 6')).toExist();
			const answers = demo.traffic.map(({ answered }) => answered).join('\n');
			expect(answers).toContain('Late 1');
			expect(answers).not.toContain('Hidden');
		})
	));

test('a record that another person finished leaves the card without a click', () =>
	run(
		Effect.gen(function* () {
			const { demo, session } = yield* opens(6);
			yield* demo.client.ArchiveRepair({ id: 'late-0' });
			yield* session.wait('15 seconds');
			yield* session.answered;
			expect(rowsIn(session)).toEqual(['Late 1', 'Late 2', 'Late 3', 'Late 4', 'Late 5']);
			yield* session.expect(link(/^Show all/)).toBeAbsent();
			yield* session.expect(button('Try again')).toBeAbsent();
		})
	));

test('a dashboard refuses a lens that no resource has, and one it lists twice', () => {
	const panelWith = (...lists: readonly Admin.AnyLens[]) =>
		Admin.Panel('TestAdmin', {
			serves: { commands: [] },
			resources: DemoAdmin.resources,
			dashboards: [Admin.Dashboard('Today', { metrics: [], lists })]
		} as never);
	const [overdue] = Repairs.lenses;
	const Stray = { ...overdue, lensId: 'Stray' } as unknown as Admin.AnyLens;
	expect(() => panelWith(Stray)).toThrow(
		'Today lists Stray, which no resource of TestAdmin has in its lenses'
	);
	expect(() => panelWith(overdue, overdue)).toThrow('Today lists Overdue twice');
});
