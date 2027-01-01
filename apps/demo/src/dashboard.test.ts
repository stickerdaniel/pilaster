import * as Effect from 'effect/Effect';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import * as Admin from '#repo/core';
import { fieldTypes } from '#repo/fields';
import { pagesOf } from '#repo/ui';
import { Accounts } from './accounts/Accounts.ts';
import { holds } from './acting.ts';
import { Bookings } from './bookings/Bookings.ts';
import { personWith } from './ChoosePerson.ts';
import { DemoApi } from './demo.ts';
import { generateFixtures } from './fixtures.ts';
import { Checklists } from './checklists/Checklists.ts';
import { Firms } from './firms/Firms.ts';
import { Quotes } from './firms/Quotes.ts';
import { Locations } from './locations/Locations.ts';
import { Parts } from './parts/Parts.ts';
import { Declined, Held, OpenRepairs, PerRoom, ToConfirm } from './overview.ts';
import { DemoSources } from './pages.ts';
import { Repairs } from './repairs/Repairs.ts';
import { Rooms } from './rooms/Rooms.ts';
import { button, visit } from './testing/app.ts';
import { bookingsAround, NOON } from './testing/overview.ts';
import { startDemo } from './testing/server.ts';

vi.hoisted(() => {
	process.env['TZ'] = 'Pacific/Kiritimati';
});

const { set } = Effect.runSync(generateFixtures(NOON, 1000));
const { red, ending, bookingsOf, BOOKINGS } = bookingsAround(set);
const OFFICE = '1';
const MEMBER = '9';
const personIn = (role: string) => set.persons.find((person) => person.role === role)?.id ?? '';
const few = { ...set, bookings: BOOKINGS };

beforeEach(() => {
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.setSystemTime(NOON);
});
afterEach(() => {
	vi.useRealTimers();
});

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

type Session = Effect.Success<ReturnType<typeof visit>>;
type Target = Parameters<typeof Locator.inside>[1];

const heading = HtmlLocator.role('heading', { level: 1 });
const area = (name: string) => HtmlLocator.role('navigation', { name });
const textsIn = (session: Session, target: Target) => session.root.all(target).map(Locator.textOf);
const menuOf = (session: Session) =>
	textsIn(session, Locator.inside(area('Menu'), HtmlLocator.role('link')));
const inParts = Locator.inside(Locator.tag('main'), Locator.tag('section'));
const inNumbers = Locator.and(
	Locator.inside(Locator.tag('main'), Locator.tag('li')),
	Locator.not(Locator.inside(inParts, Locator.tag('li')))
);
const cardsOf = (session: Session, target = inNumbers) =>
	textsIn(session, target).map((text) =>
		text.replace(Held.help ?? '', '').replace(ToConfirm.help ?? '', '')
	);
const cardOf = (session: Session, { title, by }: Admin.AnyMetric) => {
	const texts = cardsOf(session, by === undefined ? inNumbers : inParts);
	const [text, ...more] = texts.filter((text) => text.startsWith(title));
	expect(more, title).toEqual([]);
	return text?.slice(title.length);
};
const link = (name: string) => HtmlLocator.role('link', { name });
const hrefOf = (session: Session, target: Target) => {
	const [node] = session.root.all(target);
	return node && 'attrs' in node ? String(node.attrs?.['href']) : '';
};
const chooses = Effect.fn(function* (session: Session, period: string) {
	yield* session.click(HtmlLocator.role('combobox', { name: 'Period' }));
	yield* session.click(HtmlLocator.role('option', { name: period }));
});
const opens = Effect.fn(function* (url: string, options: Parameters<typeof visit>[1] = {}) {
	const session = yield* visit(url, { url: '/', ...options });
	yield* session.answered;
	return session;
});

const panelWith = (...dashboards: readonly Admin.AnyDashboard[]) =>
	pagesOf(
		class extends Admin.Panel('TestAdmin', {
			serves: DemoApi,
			resources: [Bookings, Rooms, Repairs, Parts, Locations, Accounts, Checklists, Firms, Quotes],
			dashboards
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

const boardOf = <const M extends readonly Admin.AnyMetric[]>(name: string, metrics: M) =>
	class extends Admin.Dashboard(name, { metrics, startsWith: 'last 30 days' }) {};

test('a named period begins in the zone of the person and stands beside the same point of the one before', () =>
	run(
		Effect.gen(function* () {
			const JAN_5_AT_1 = ending(0, { hours: -1 });
			const JAN_4_AT_23 = ending(0, { hours: -3 });
			const JAN_4_AT_1 = ending(0, { hours: -25 });
			const JAN_1_AT_1 = ending(-4, { hours: -1 });
			const DEC_5_AT_1 = ending(-31, { hours: -1 });
			const DEC_5_AT_3 = ending(-31, { hours: 1 });
			const { url } = yield* startDemo({
				...set,
				bookings: bookingsOf([
					JAN_5_AT_1,
					JAN_4_AT_23,
					JAN_4_AT_1,
					JAN_1_AT_1,
					DEC_5_AT_1,
					DEC_5_AT_3
				])
			});
			const session = yield* opens(url);
			for (const [period, count, before, span] of [
				['Today', 1, 1, 'Jan 5 compared with Jan 4'],
				['Yesterday', 2, 0, 'Jan 4 compared with Jan 3'],
				[
					'This week',
					3,
					0,
					'Jan 4, 2027 to Jan 5, 2027 compared with Dec 28, 2026 to Dec 29, 2026'
				],
				['This month', 4, 1, 'Jan 1, 2027 to Jan 5, 2027 compared with Dec 1, 2026 to Dec 5, 2026'],
				['This year', 4, 0, 'Jan 1, 2027 to Jan 5, 2027 compared with Jan 1, 2026 to Jan 5, 2026']
			] as const) {
				yield* chooses(session, period);
				yield* session.answered;
				expect(cardOf(session, Held), period).toMatch(
					new RegExp(`^${count}bookings?.*Previous ${before}$`)
				);
				yield* session.expect(Locator.text(span)).toExist();
				const list = yield* visit(url, { url: hrefOf(session, link(Held.title)) });
				yield* list.answered;
				expect(list.rows(), period).toHaveLength(count);
			}
		})
	));

test('the dashboard is the first page after the sign-in and the first entry of the menu', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const session = yield* opens(url);
			expect(session.history.current().url).toBe('/overview');
			yield* session.expect(heading).toHaveText('Dashboard');
			expect(menuOf(session)).toEqual([
				'Dashboard',
				'Bookings 2 waiting',
				'Calendar',
				'Rooms',
				'Requests',
				'Repairs',
				'Overdue 9 waiting',
				'Archived by me',
				'Parts',
				'Locations',
				'Accounts',
				'Checklists',
				'House rules'
			]);
		})
	));

test('a card names its number, the number before and whether the change is good', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const session = yield* opens(url);
			expect(cardOf(session, ToConfirm)).toBe('1bookingNow');
			expect(cardOf(session, Held)).toBe('3bookings+50% (better)Previous 2');
			expect(cardOf(session, Declined)).toBe('1bookingPrevious 0');

			class Any extends Admin.Metric('Any', { of: Bookings, period: 'end' }) {}
			const other = yield* startDemo({
				...set,
				bookings: bookingsOf([
					ending(-1),
					ending(-31),
					ending(-32),
					ending(-3, { status: 'declined' }),
					ending(-5, { status: 'declined' }),
					ending(-34, { status: 'declined' })
				])
			});
			const views = panelWith(boardOf('Turned', [Held, Declined, Any]));
			const turned = yield* opens(other.url, { views });
			expect(cardOf(turned, Held)).toBe('1booking-50% (worse)Previous 2');
			expect(cardOf(turned, Declined)).toBe('2bookings+100% (worse)Previous 1');
			expect(cardOf(turned, Any)).toBe('3bookings0%Previous 3');
		})
	));

const largestFirst = (counts: ReadonlyMap<string, number>) =>
	[...counts].toSorted(([, a], [, b]) => b - a);

test('the parts stand by size under their names, five of them until the rest opens', () =>
	run(
		Effect.gen(function* () {
			const bookings = set.bookings.filter(
				({ roomId }, index) => index % ((Number(roomId) % 7) + 1) === 0
			);
			const { url } = yield* startDemo({ ...set, bookings });
			const views = panelWith(boardOf('Overview', [PerRoom]));
			const session = yield* opens(url, { views, url: '/overview?period=last+12+months' });
			const inRooms = new Map<string, number>();
			for (const { roomId, status, end } of bookings) {
				if (status !== 'confirmed' || end > NOON) continue;
				const name = set.rooms.find(({ id }) => id === roomId)?.name ?? '';
				inRooms.set(name, (inRooms.get(name) ?? 0) + 1);
			}
			const total = [...inRooms.values()].reduce((sum, count) => sum + count, 0);
			const sizes = largestFirst(inRooms).map(([, count]) => count);
			expect(sizes[0]).toBeGreaterThan(sizes[4] ?? 0);
			const shown = () =>
				textsIn(session, Locator.inside(inParts, HtmlLocator.role('link')))
					.slice(1)
					.map((text) => /^(.*?)(\d+)$/.exec(text)?.slice(1) ?? [])
					.map(([name = '', count]) => [name, Number(count)] as const);

			expect(cardOf(session, PerRoom)).toMatch(new RegExp(`^${total}bookings`));
			expect(shown().map(([, count]) => count)).toEqual(sizes.slice(0, 5));
			const rest = button(`${inRooms.size - 5} more`);
			yield* session.expect(rest).toHaveAttribute('aria-expanded', 'false');
			yield* session.click(rest);
			yield* session.expect(rest).toHaveAttribute('aria-expanded', 'true');
			expect(shown().map(([, count]) => count)).toEqual(sizes);
			expect(new Map(shown())).toEqual(inRooms);
			yield* session.click(rest);
			expect(shown()).toHaveLength(5);
		})
	));

test('a part is named by the label of its choice, an empty one reads "Not set" and leads to its records', () =>
	run(
		Effect.gen(function* () {
			class PerType extends Admin.Metric('PerType', { of: Rooms, by: 'type' }) {}
			class PerPlace extends Admin.Metric('PerPlace', {
				of: Rooms,
				by: 'locationId'
			}) {}
			const { url } = yield* startDemo(few);
			const session = yield* opens(url, {
				views: panelWith(boardOf('House', [PerType, PerPlace]))
			});
			const [types, places] = textsIn(session, inParts);
			const labs = set.rooms.filter(({ type }) => type === 'lab').length;
			expect(types).toContain(`Test lab${labs}`);
			const nowhere = set.rooms.filter(({ locationId }) => locationId === null).length;
			expect(places).toContain(`Not set${nowhere}`);
			const list = yield* opens(url, {
				url: hrefOf(session, HtmlLocator.role('link', { name: /^Not set/ }))
			});
			expect(list.history.current().url).toBe('/rooms?locationId=');
			expect(list.rows()).toHaveLength(nowhere);
		})
	));

test('beyond a hundred parts, one line holds the bookings of all others', () =>
	run(
		Effect.gen(function* () {
			class PerPerson extends Admin.Metric('PerPerson', { of: Bookings, by: 'personId' }) {}
			const [person] = set.persons;
			const persons = Array.from({ length: 120 }, (_, index) => ({
				...(person as (typeof set.persons)[number]),
				id: String(index + 1),
				name: `Person ${index + 1}`
			}));
			const bookings = set.bookings.map((booking, index) => ({
				...booking,
				personId: String(Math.min(index % 130, 119) + 1)
			}));
			const { url } = yield* startDemo({ ...set, persons, bookings });
			const session = yield* opens(url, { views: panelWith(boardOf('People', [PerPerson])) });
			yield* session.click(button('95 or more'));
			const counts = new Map(
				[...Map.groupBy(bookings, ({ personId }) => personId)].map(([id, all]) => [id, all.length])
			);
			expect(counts.size).toBe(120);
			const others = largestFirst(counts)
				.slice(100)
				.reduce((sum, [, count]) => sum + count, 0);
			expect(cardOf(session, PerPerson)).toMatch(new RegExp(`Others${others}$`));
		})
	));

test('the period stands in the address and in words, in the days of the browser', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const session = yield* opens(url);
			const says = (text: string) => session.expect(Locator.text(text)).toExist();
			yield* says('Dec 6, 2026 to Jan 5, 2027 compared with Nov 6, 2026 to Dec 6, 2026');
			yield* chooses(session, 'Last 7 days');
			yield* session.answered;
			expect(session.history.current().url).toBe('/overview?period=last+7+days');
			yield* says('Dec 29, 2026 to Jan 5, 2027 compared with Dec 22, 2026 to Dec 29, 2026');
			expect(cardOf(session, Held)).toBe('2bookingsPrevious 0');

			const reloaded = yield* opens(url, { url: '/overview?period=last+7+days' });
			yield* reloaded
				.expect(HtmlLocator.role('combobox', { name: 'Period' }))
				.toHaveText('Last 7 days');
			expect(cardOf(reloaded, Held)).toBe('2bookingsPrevious 0');
			yield* chooses(reloaded, 'Last 30 days');
			expect(reloaded.history.current().url).toBe('/overview');
		})
	));

test('each card and each part leads to a list with as many records as it counts', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(set);
			const session = yield* opens(url, { url: '/overview?period=last+90+days' });
			const parts = Locator.inside(inParts, Locator.inside(Locator.tag('li'), Locator.tag('a')));
			const leads = [ToConfirm, OpenRepairs, Held, Declined, PerRoom].map((metric) => ({
				href: hrefOf(session, link(metric.title)),
				count: Number.parseInt(cardOf(session, metric)?.replaceAll(',', '') ?? '', 10),
				noun: metric.of.noun.other
			}));
			const part = session.root
				.all(parts)
				.map((node) => ({
					href: 'attrs' in node ? String(node.attrs?.['href']) : '',
					count: Number(/\d+$/.exec(Locator.textOf(node))?.[0])
				}))
				.find(({ href }) => href.startsWith('/bookings?'));
			leads.push({ href: part?.href ?? '', count: part?.count ?? 0, noun: 'bookings' });
			for (const { href, count, noun } of leads) {
				expect(count, href).toBeGreaterThan(0);
				const list = yield* opens(url, { url: href });
				expect(list.history.current().url).toBe(href);
				yield* list.expect(Locator.text(`${count.toLocaleString('en')} ${noun}`)).toExist();
			}
		})
	));

test('a card that counts a span, a text or no value leads to a list with as many records', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const metrics = [
				Admin.Metric('Dear', { of: Repairs, filters: { cost: [{ from: 60, to: 100 }] } }),
				Admin.Metric('Free', { of: Repairs, filters: { cost: [null] } }),
				Admin.Metric('Door', { of: Repairs, filters: { description: [{ contains: 'The Door' }] } }),
				Admin.Metric('Soon', { of: Repairs, filters: { due: [{ to: '2027-01-15' }] } })
			];
			const views = panelWith(boardOf('Money', metrics));
			const session = yield* opens(url, { views });
			for (const metric of metrics) {
				const count = Number.parseInt(cardOf(session, metric) ?? '', 10);
				expect(count, metric.title).toBeGreaterThan(0);
				const list = yield* opens(url, { views, url: hrefOf(session, link(metric.title)) });
				yield* list.expect(Locator.text(`${count} repairs`)).toExist();
				yield* list.expect(HtmlLocator.role('button', { name: /^Remove the filter/ })).toExist();
			}
		})
	));

test('a booking of another person changes the numbers within seconds', () =>
	run(
		Effect.gen(function* () {
			const { url, client } = yield* startDemo(few);
			const session = yield* opens(url);
			const waiting = few.bookings.find(({ status, end }) => status === 'requested' && end < NOON);
			const { id = '', roomId = '' } = waiting ?? {};
			yield* client.ConfirmBooking({ bookingId: id, roomId });
			yield* session.wait('5 seconds');
			yield* session.answered;
			expect(cardOf(session, Held)).toBe('4bookings+100% (better)Previous 2');
			expect(cardOf(session, PerRoom)).toMatch(/^4bookings/);
		})
	));

test('a hidden tab asks for nothing, and asks once when it is shown again', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const session = yield* opens(url);
			expect(session.inputs('BookingTally')).toHaveLength(6);
			yield* session.wait('5 seconds');
			yield* session.answered;
			expect(session.inputs('BookingTally')).toHaveLength(5);
			yield* session.setVisible(false);
			yield* session.wait('5 seconds');
			yield* session.wait('10 minutes');
			expect(session.inputs('BookingTally')).toEqual([]);
			yield* session.setVisible(true);
			yield* session.answered;
			expect(session.inputs('BookingTally')).toHaveLength(6);
		})
	));

test('each person sees the cards of their rights, counted over the records they may see', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const member = yield* opens(url, { person: MEMBER });
			expect(cardsOf(member).filter((text) => /Now$|Previous/.test(text))).toEqual([
				'Future requests0bookingsNow',
				'Bookings held1bookingPrevious 0',
				'Declined bookings0bookingsPrevious 0'
			]);
			expect(cardOf(member, PerRoom)).toBe(`1booking${red.label}1`);

			const visible = set.repairs.filter(({ archived, internal }) => !archived && !internal);
			const caretaker = yield* opens(url, { person: personIn('caretaker') });
			const card = `Open repairs${visible.length}repairsNow`;
			expect(cardsOf(caretaker).filter((text) => /Now$|Previous/.test(text))).toEqual([card]);
			expect(cardsOf(caretaker, inParts)).toEqual([
				expect.stringMatching(/^Coins for repairs per room/)
			]);
			yield* caretaker.expect(HtmlLocator.role('combobox', { name: 'Period' })).toBeAbsent();
		})
	));

test('a metric that reads a field a rule may hide is absent', () =>
	run(
		Effect.gen(function* () {
			const { access } = Bookings;
			yield* Effect.addFinalizer(() => Effect.sync(() => Object.assign(Bookings, { access })));
			Object.assign(Bookings, { access: { roomId: { hidden: () => true } } });
			const { url } = yield* startDemo(few);
			const session = yield* opens(url);
			expect(cardOf(session, PerRoom)).toBeUndefined();
			expect(cardOf(session, Held)).toMatch(/^3bookings/);
		})
	));

test('without a metric for a person, the dashboard is in no menu and the first list opens', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const views = panelWith(boardOf('Overview', [ToConfirm, Held]));
			const person = personIn('caretaker');
			const session = yield* opens(url, { person, views });
			expect(session.history.current().url).toBe('/rooms');
			expect(menuOf(session)).toEqual([
				'Rooms',
				'Repairs',
				'Parts',
				'Locations',
				'Accounts',
				'Checklists'
			]);
			const linked = yield* opens(url, { person, views, url: '/overview' });
			expect(linked.history.current().url).toBe('/rooms');
		})
	));

test('a card leaves when the server takes the right to its number away', () =>
	run(
		Effect.gen(function* () {
			const { url, makeMember } = yield* startDemo(few);
			const session = yield* opens(url);
			yield* makeMember(OFFICE);
			yield* session.wait('5 seconds');
			yield* session.answered;
			expect(cardOf(session, OpenRepairs)).toBeUndefined();
			expect(cardOf(session, Held)).toMatch(/^0bookings/);
		})
	));

test('a number that fails says so and tries again, and the others stay', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const renamed: Record<string, string> = { RepairTally: 'Nothing' };
			const session = yield* opens(url, { renamed });
			expect(cardOf(session, OpenRepairs)).toBe('No answerNowTrying again');
			expect(cardOf(session, Held)).toMatch(/^3bookings/);
			delete renamed['RepairTally'];
			yield* session.wait('5 seconds');
			yield* session.answered;
			const known = '84repairsNow';
			expect(cardOf(session, OpenRepairs)).toBe(known);

			renamed['RepairTally'] = 'Nothing';
			yield* session.wait('5 seconds');
			yield* session.answered;
			expect(cardOf(session, OpenRepairs)).toBe('84repairsNowNot up to date');
			delete renamed['RepairTally'];
			session.inputs('');
			yield* session.wait('2 seconds');
			yield* session.answered;
			expect(session.inputs('RepairTally')).toEqual([]);
			yield* session.wait('5 seconds');
			yield* session.answered;
			expect(cardOf(session, OpenRepairs)).toBe(known);
		})
	));

test('the last period chosen wins, and the old numbers stay until its answer', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const session = yield* opens(url);
			const { caught, release } = yield* session.delayNext('BookingTally');
			yield* chooses(session, 'Last 7 days');
			yield* session.until(caught);
			yield* session.hold(['BookingTally']);
			yield* chooses(session, 'Last 90 days');
			expect(cardOf(session, Held)).toMatch(/^\d/);
			yield* session.expect(Locator.attr('aria-busy', 'true')).toExist();
			yield* session.answered;
			yield* release;
			yield* session.answered;
			expect(cardOf(session, Held)).toBe('6bookingsPrevious 0');
			expect(cardOf(session, PerRoom)).toMatch(/^6bookings/);
			yield* session.expect(Locator.attr('aria-busy', 'true')).toBeAbsent();
		})
	));

test('a second dashboard is a tab, with the count of what waits there', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const views = panelWith(
				boardOf('Overview', [Held]),
				boardOf('Waiting', [ToConfirm, OpenRepairs])
			);
			const session = yield* opens(url, { views });
			const tabs = Locator.inside(area('Dashboards'), HtmlLocator.role('link'));
			expect(textsIn(session, tabs)).toEqual(['Overview', 'Waiting85']);
			expect(menuOf(session).filter((entry) => entry.startsWith('Dashboard'))).toHaveLength(1);
			yield* session.follow(hrefOf(session, link('Waiting85')));
			yield* session.answered;
			expect(session.history.current().url).toBe('/waiting');
			expect(cardOf(session, OpenRepairs)).toMatch(/^84repairs/);
			expect(cardOf(session, Held)).toBeUndefined();

			const member = yield* opens(url, { views, person: MEMBER });
			expect(textsIn(member, tabs)).toEqual(['Overview', 'Waiting0']);
			const caretaker = yield* opens(url, { views, person: personIn('caretaker') });
			expect(caretaker.history.current().url).toBe('/waiting');
			yield* caretaker.expect(area('Dashboards')).toBeAbsent();
		})
	));

test('a tab leaves when the server takes the right to its numbers away', () =>
	run(
		Effect.gen(function* () {
			const { url, makeMember } = yield* startDemo(few);
			const views = panelWith(
				boardOf('Overview', [Held]),
				boardOf('Waiting', [OpenRepairs]),
				boardOf('Rest', [ToConfirm])
			);
			const session = yield* opens(url, { views });
			const tabs = Locator.inside(area('Dashboards'), HtmlLocator.role('link'));
			expect(textsIn(session, tabs)).toEqual(['Overview', 'Waiting84', 'Rest1']);
			yield* makeMember(OFFICE);
			yield* session.wait('5 seconds');
			yield* session.answered;
			expect(textsIn(session, tabs)).toEqual(['Overview', 'Rest0']);
		})
	));

test('without the right to the first dashboard, its page leads to the others', () =>
	run(
		Effect.gen(function* () {
			const denial = Locator.text('You do not have the right to see these numbers.');
			const { url, makeMember } = yield* startDemo(few);
			const views = panelWith(boardOf('Waiting', [OpenRepairs]), boardOf('Overview', [Held]));
			const session = yield* opens(url, { views });
			yield* makeMember(OFFICE);
			yield* session.wait('5 seconds');
			yield* session.answered;
			yield* session.expect(denial).toExist();
			const tab = Locator.inside(area('Dashboards'), HtmlLocator.role('link'));
			expect(textsIn(session, tab)).toEqual(['Overview']);
			yield* session.follow(hrefOf(session, tab) ?? '');
			yield* session.answered;
			yield* session.expect(denial).toBeAbsent();
			expect(session.history.current().url).toBe('/overview');
		})
	));

test('the help of a metric opens at a press', () =>
	run(
		Effect.gen(function* () {
			const help = 'Requests with an end in the future.';
			class Waits extends Admin.Metric('Waits', { of: Bookings, help }) {}
			const { url } = yield* startDemo(few);
			const session = yield* opens(url, { views: panelWith(boardOf('Overview', [Waits])) });
			const tooltip = Locator.and(HtmlLocator.role('tooltip'), Locator.attr('data-open', ''));
			yield* session.expect(tooltip).toBeAbsent();
			yield* session.click(button('About Waits'));
			yield* session.expect(tooltip).toHaveText(help);
		})
	));

test('the help of a metric holds a link, and a press shows both', () =>
	run(
		Effect.gen(function* () {
			const help = 'Requests with an end in the future.';
			const helpLink = { title: 'How we count', href: 'https://help.example/counting' };
			class Waits extends Admin.Metric('Waits', { of: Bookings, help, helpLink }) {}
			const { url } = yield* startDemo(few);
			const session = yield* opens(url, { views: panelWith(boardOf('Overview', [Waits])) });
			const note = HtmlLocator.role('dialog', { name: 'About Waits' });
			yield* session.expect(note).toBeAbsent();
			yield* session.click(button('About Waits'));
			yield* session.expect(Locator.inside(note, Locator.tag('p'))).toHaveText(help);
			const link = Locator.inside(note, Locator.tag('a'));
			yield* session.expect(link).toHaveText('How we count (opens in a new tab)');
			yield* session.expect(link).toHaveAttribute('href', helpLink.href);
		})
	));

test.each([
	[
		{ help: 'All of them.', helpLink: { title: 'More', href: 'javascript:alert(1)' } },
		'The link More of Waits leads to javascript:alert(1). An address starts with https:, http:, mailto: or a slash'
	],
	[
		{ helpLink: { title: 'More', href: '/house-rules' } },
		'Waits has a helpLink and no help. Say in help what the number counts.'
	]
])('a link in the help of a metric that nobody could use stops the start', (options, message) => {
	expect(() => Admin.Metric('Waits', { of: Bookings, ...options })).toThrow(message);
});

test.each([
	[['Rooms'], 'The resource Rooms and the dashboard Rooms have the address /rooms. Rename one.'],
	[
		['Overview', 'overview'],
		'The dashboard overview and the dashboard Overview have the address /overview. Rename one.'
	],
	[['SignOut'], 'The dashboard SignOut and the sign-out have the address /sign-out. Rename one.']
])('a page at an address that is taken stops the start: %s', (names, message) => {
	expect(() => panelWith(...names.map((name) => boardOf(name, [Held])))).toThrow(message);
});
