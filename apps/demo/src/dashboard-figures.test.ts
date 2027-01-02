import * as Effect from 'effect/Effect';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import * as Admin from '#repo/core';
import { fieldTypes } from '#repo/fields';
import { pagesOf } from '#repo/ui';
import { Accounts } from './accounts/Accounts.ts';
import { CurrentPerson, holds } from './acting.ts';
import { Bookings } from './bookings/Bookings.ts';
import { DemoApi } from './demo.ts';
import { generateFixtures } from './fixtures.ts';
import { Checklists } from './checklists/Checklists.ts';
import { Firms } from './firms/Firms.ts';
import { Quotes } from './firms/Quotes.ts';
import { Locations } from './locations/Locations.ts';
import { CostPerRoom, Held, HeldPerDay, PartPrice, RepairCost } from './overview.ts';
import { DemoSources } from './pages.ts';
import { Parts } from './parts/Parts.ts';
import { Repairs } from './repairs/Repairs.ts';
import { Rooms } from './rooms/Rooms.ts';
import { button, visit } from './testing/app.ts';
import { bookingsAround, NOON } from './testing/overview.ts';
import { startDemo } from './testing/server.ts';

vi.hoisted(() => {
	process.env['TZ'] = 'Pacific/Kiritimati';
});

const HOUR = 3_600_000;
const { set } = Effect.runSync(generateFixtures(NOON, 1000));
const { blue, ending, bookingsOf } = bookingsAround(set);
const bookings = bookingsOf([
	ending(-59, { hours: 1 }),
	ending(-30, { hours: 1 }),
	ending(-29),
	ending(-19),
	ending(-19, { hours: 5, room: blue }),
	ending(0)
]);
const few = { ...set, bookings };

beforeEach(() => {
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.setSystemTime(NOON);
});
afterEach(() => void vi.useRealTimers());

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

type Session = Effect.Success<ReturnType<typeof visit>>;

const showing = (...metrics: readonly Admin.AnyMetric[]) =>
	pagesOf(
		class extends Admin.Panel('TestAdmin', {
			serves: DemoApi,
			resources: [Bookings, Rooms, Repairs, Parts, Locations, Accounts, Checklists, Firms, Quotes],
			dashboards: [class extends Admin.Dashboard('Overview', { metrics }) {}]
		}) {},
		{
			title: 'Test',
			fieldTypes,
			sources: DemoSources,
			person: CurrentPerson,
			holds,
			account: ({ name }) => ({ name, detail: '' })
		}
	);

const opens = Effect.fn(function* (
	{ url }: { readonly url: string },
	metrics: readonly Admin.AnyMetric[],
	options: Parameters<typeof visit>[1] = {}
) {
	const session = yield* visit(url, {
		url: '/overview?period=last+30+days',
		views: showing(...metrics),
		...options
	});
	yield* session.answered;
	return session;
});

const cardOf = (session: Session, { title }: Admin.AnyMetric) =>
	['li', 'section']
		.flatMap((tag) => session.root.all(Locator.inside(Locator.tag('main'), Locator.tag(tag))))
		.map(Locator.textOf)
		.find((text) => text.startsWith(title))
		?.slice(title.length)
		.replace(Held.help ?? '', '');
const hrefOf = (session: Session, { title }: Admin.AnyMetric) => {
	const [node] = session.root.all(HtmlLocator.role('link', { name: title }));
	return node && 'attrs' in node ? String(node.attrs?.['href']) : '';
};

const chart = HtmlLocator.role('slider');
const attrOf = (session: Session, target: Locator.Locator, name: string) => {
	const [node] = session.root.all(target);
	return node && 'attrs' in node ? node.attrs?.[name] : undefined;
};
const barAt = (session: Session) => String(attrOf(session, chart, 'aria-valuetext'));
const barsOf = Effect.fn(function* (session: Session) {
	yield* session.keydown(chart, 'Home');
	const bars = [barAt(session)];
	for (;;) {
		yield* session.keydown(chart, 'ArrowRight');
		if (barAt(session) === bars.at(-1)) return bars;
		bars.push(barAt(session));
	}
});

test('a trend has a bar for each day, its number is their sum, and its list has as many rows', () =>
	run(
		Effect.gen(function* () {
			const demo = yield* startDemo(few);
			const session = yield* opens(demo, [Held, HeldPerDay]);
			expect(cardOf(session, Held)).toBe('5bookings+400% (better)Previous 1');
			expect(cardOf(session, HeldPerDay)).toMatch(/^\+300% \(better\)4bookingsPrevious 1/);
			const bars = yield* barsOf(session);
			expect(bars).toHaveLength(30);
			expect(bars.filter((bar) => !bar.endsWith(', 0 bookings'))).toEqual([
				'Dec 7, 2026, 1 booking',
				'Dec 17, 2026, 2 bookings',
				'Jan 5, 2027, 1 booking'
			]);
			for (const [metric, count] of [
				[Held, 5],
				[HeldPerDay, 4]
			] as const) {
				const list = yield* visit(demo.url, { url: hrefOf(session, metric) });
				yield* list.answered;
				yield* list.expect(Locator.text(`${count} bookings`)).toExist();
			}
		})
	));

test('a booking between now of 30 days ago and the next midnight counts without bars alone', () =>
	run(
		Effect.gen(function* () {
			const demo = yield* startDemo({
				...set,
				bookings: bookingsOf([ending(-30, { hours: 1 }), ending(-3), ending(-2)])
			});
			const session = yield* opens(demo, [Held, HeldPerDay]);
			expect(cardOf(session, Held)).toMatch(/^3bookings/);
			expect(cardOf(session, HeldPerDay)).toMatch(/^2bookingsPrevious 0/);
			for (const [metric, count] of [
				[Held, 3],
				[HeldPerDay, 2]
			] as const) {
				const list = yield* visit(demo.url, { url: hrefOf(session, metric) });
				yield* list.answered;
				expect(list.rows()).toHaveLength(count);
			}
		})
	));

test('a booking that ends later today is in no number, no bar and no list of bookings held', () =>
	run(
		Effect.gen(function* () {
			const demo = yield* startDemo({
				...set,
				bookings: bookingsOf([ending(-2), ending(0, { hours: -1 }), ending(0, { hours: 2 })])
			});
			const session = yield* opens(demo, [Held, HeldPerDay]);
			expect(cardOf(session, Held)).toMatch(/^2bookings/);
			expect(cardOf(session, HeldPerDay)).toMatch(/^2bookings/);
			expect((yield* barsOf(session)).at(-1)).toBe('Jan 5, 2027, 1 booking');
			for (const metric of [Held, HeldPerDay]) {
				const list = yield* visit(demo.url, { url: hrefOf(session, metric) });
				yield* list.answered;
				expect(list.rows()).toHaveLength(2);
			}
		})
	));

test('a shared list moves on with the days, and a list of two dates keeps its days', () =>
	run(
		Effect.gen(function* () {
			const demo = yield* startDemo({
				...set,
				bookings: bookingsOf([ending(-29), ending(-2), ending(0, { hours: 2 })])
			});
			const shared = hrefOf(yield* opens(demo, [HeldPerDay]), HeldPerDay);
			const dates = '/bookings?end=2026-12-07..2027-01-05';
			for (const [days, moving, kept] of [
				[0, 2, 3],
				[1, 2, 3],
				[28, 1, 3]
			] as const) {
				vi.setSystemTime(NOON + days * 24 * HOUR);
				for (const [url, count] of [
					[shared, moving],
					[dates, kept]
				] as const) {
					const list = yield* visit(demo.url, { url });
					yield* list.answered;
					expect([days, url, list.rows().length]).toEqual([days, url, count]);
				}
			}
			expect(shared).toContain('end=today+and+the+29+days+before');
		})
	));

test('the keys walk from day to day, and the chart is one stop with a name', () =>
	run(
		Effect.gen(function* () {
			const session = yield* opens(yield* startDemo(few), [HeldPerDay]);
			expect(session.root.all(chart)).toHaveLength(1);
			expect(attrOf(session, chart, 'aria-label')).toBe(
				'Bookings held over time, last 30 days, per day'
			);
			const day = 'Jan 4, 2027, 0 bookings';
			yield* session.expect(Locator.text(day, { exact: false })).toBeAbsent();
			yield* session.focus(chart);
			yield* session.keydown(chart, 'ArrowLeft');
			expect(barAt(session)).toBe(day);
			yield* session.expect(Locator.text(day)).toExist();
			yield* session.keydown(chart, 'Home');
			expect(barAt(session)).toBe('Dec 7, 2026, 1 booking');
			yield* session.keydown(chart, 'End');
			expect(barAt(session)).toBe('Jan 5, 2027, 1 booking');
			yield* session.blur(chart);
			yield* session.expect(Locator.text('Jan 5, 2027, 1 booking', { exact: false })).toBeAbsent();
		})
	));

test('90 days are 13 weeks, and the last bar has seven days', () =>
	run(
		Effect.gen(function* () {
			const session = yield* opens(yield* startDemo(few), [HeldPerDay], {
				url: '/overview?period=last+90+days'
			});
			expect(attrOf(session, chart, 'aria-label')).toMatch(/per week$/);
			const bars = yield* barsOf(session);
			expect(bars).toHaveLength(13);
			expect(bars.at(-1)).toBe('Dec 30, 2026 to Jan 5, 2027, 1 booking');
		})
	));

test('the bars move on when a new day begins', () =>
	run(
		Effect.gen(function* () {
			const session = yield* opens(yield* startDemo(few), [HeldPerDay]);
			vi.setSystemTime(NOON + 24 * HOUR);
			yield* session.wait('10 minutes');
			yield* session.answered;
			expect((yield* barsOf(session)).at(-1)).toBe('Jan 6, 2027, 0 bookings');
			expect(cardOf(session, HeldPerDay)).toMatch(/^\+50% \(better\)3bookings/);
		})
	));

const costing = (...costs: ReadonlyArray<number | null>) => ({
	...few,
	repairs: costs.map((cost, index) => ({
		...(set.repairs[index] as (typeof set.repairs)[number]),
		archived: false,
		cost
	}))
});

test('a sum over its goal says 120 % with a full bar, and one below says how far it is', () =>
	run(
		Effect.gen(function* () {
			const bar = HtmlLocator.role('progressbar');
			class Spent extends Admin.Metric('Spent', { of: Repairs, sum: 'cost', goal: 50_000 }) {}
			const above = yield* opens(yield* startDemo(costing(40_000, null, 20_000)), [Spent]);
			expect(cardOf(above, Spent)).toBe('60,000120%xof 50,000');
			expect(attrOf(above, bar, 'aria-valuenow')).toBe('50000');
			expect(attrOf(above, bar, 'aria-valuemax')).toBe('50000');
			expect(attrOf(above, bar, 'aria-valuetext')).toBe('120% of 50,000');
			const below = yield* opens(yield* startDemo(costing(49_999)), [Spent]);
			expect(cardOf(below, Spent)).toBe('49,99999%xof 50,000');
		})
	));

test('the parts of a sum add up to it, and those of an average stand alone', () =>
	run(
		Effect.gen(function* () {
			class MeanCost extends Admin.Metric('MeanCost', {
				of: Repairs,
				average: 'cost',
				by: 'internal'
			}) {}
			const { repairs } = costing(300, 100, 50, null);
			const set = {
				...few,
				repairs: repairs.map((repair, index) => ({ ...repair, internal: index === 1 }))
			};
			const session = yield* opens(yield* startDemo(set), [CostPerRoom, MeanCost]);
			expect(cardOf(session, CostPerRoom)).toMatch(/^Now450/);
			expect(cardOf(session, MeanCost)).toBe('Now150No175Yes100');
		})
	));

test('the average price has its sign and cents, and is absent for a person from whom it is hidden', () =>
	run(
		Effect.gen(function* () {
			const demo = yield* startDemo(few);
			const prices = set.parts.flatMap(({ archived, price }) => (archived ? [] : (price ?? [])));
			const mean = prices.reduce((sum, price) => sum + price, 0) / prices.length;
			const metrics = [RepairCost, PartPrice];
			const office = yield* opens(demo, metrics);
			expect(cardOf(office, PartPrice)).toBe(`€${mean.toFixed(2)}Now`);
			const caretaker = set.persons.find(({ role }) => role === 'caretaker')?.id ?? '';
			const session = yield* opens(demo, metrics, { person: caretaker });
			expect(cardOf(session, RepairCost)).toMatch(/of 10,000$/);
			expect(cardOf(session, PartPrice)).toBeUndefined();
			expect(session.inputs('PartTally')).toEqual([]);
			const { PartTally } = yield* demo.clientOf(caretaker);
			const asked = { search: '', filters: {}, by: null };
			expect((yield* PartTally(asked)).count).toBeGreaterThan(0);
			expect(yield* Effect.flip(PartTally({ ...asked, average: 'price' }))).toMatchObject({
				_tag: 'FieldUnseen',
				field: 'price'
			});
		})
	));

test('a sum or a trend whose figure is missing says so, and asks again at a press', () =>
	run(
		Effect.gen(function* () {
			let drops = true;
			const answered = (body: string) =>
				body
					.split('\n')
					.map((line) => {
						const drop = (key: string, value: unknown) =>
							drops && key === 'figure' ? undefined : value;
						return line && JSON.stringify(JSON.parse(line, drop));
					})
					.join('\n');
			const demo = yield* startDemo(few);
			const changed = { answered };
			const sum = yield* opens(demo, [RepairCost], { changed });
			expect(cardOf(sum, RepairCost)).toBe('This number did not arriveTry again');
			const session = yield* opens(demo, [HeldPerDay], { changed });
			expect(cardOf(session, HeldPerDay)).toMatch(/^This number did not arrive/);
			expect(cardOf(session, HeldPerDay)).not.toMatch(/\d/);
			drops = false;
			yield* session.click(button('Try again'));
			yield* session.answered;
			expect(cardOf(session, HeldPerDay)).toMatch(/^\+300% \(better\)4/);
		})
	));

test('a day without a value is a gap that the chart names, and a day of zero is a zero', () =>
	run(
		Effect.gen(function* () {
			const answered = (body: string) =>
				body.replace(/"amount":\d+(?=\}\])/, '"amount":null').replace(/"amount":1\b/, '"amount":0');
			const session = yield* opens(yield* startDemo(few), [HeldPerDay], { changed: { answered } });
			const bars = yield* barsOf(session);
			expect(bars.at(-1)).toBe('Jan 5, 2027, no bookings');
			expect(bars.at(0)).toBe('Dec 7, 2026, 0 bookings');
		})
	));

test('the server refuses a zone it does not know, and the card says that no answer came', () =>
	run(
		Effect.gen(function* () {
			const answers: string[] = [];
			const session = yield* opens(yield* startDemo(few), [Held, HeldPerDay], {
				changed: {
					asked: (body) => body.replace('Pacific/Kiritimati', 'Mars/Olympus'),
					answered: (body) => {
						answers.push(body);
						return body;
					}
				}
			});
			expect(answers.join()).toContain('The server does not know the time zone Mars/Olympus.');
			expect(cardOf(session, HeldPerDay)).toMatch(/^No answer/);
			expect(cardOf(session, Held)).toMatch(/^5bookings/);
		})
	));

test('the bars of the last period chosen win, also when an older answer comes later', () =>
	run(
		Effect.gen(function* () {
			const session = yield* opens(yield* startDemo(few), [HeldPerDay]);
			const chooses = (period: string) =>
				Effect.andThen(
					session.click(HtmlLocator.role('combobox', { name: 'Period' })),
					session.click(HtmlLocator.role('option', { name: period }))
				);
			const { caught, release } = yield* session.delayNext('BookingTally');
			yield* chooses('Last 7 days');
			yield* session.until(caught);
			yield* chooses('Last 90 days');
			yield* session.answered;
			yield* release;
			yield* session.answered;
			expect(yield* barsOf(session)).toHaveLength(13);
			expect(cardOf(session, HeldPerDay)).toMatch(/6bookings/);
		})
	));
