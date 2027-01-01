import * as Effect from 'effect/Effect';
import * as KeyValueStore from 'effect/persistence/KeyValueStore';
import * as Layer from 'effect/Layer';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type * as Admin from '#repo/core';
import { Bookings } from './bookings/Bookings.ts';
import { generateFixtures } from './fixtures.ts';
import { Held, HeldPerDay, RepairCost } from './overview.ts';
import { Repairs } from './repairs/Repairs.ts';
import { Rooms } from './rooms/Rooms.ts';
import { button, visit } from './testing/app.ts';
import { AllBookings, CARDS, EndedPerDay, InternalCost, numbersPages } from './testing/numbers.ts';
import { bookingsAround, NOON } from './testing/overview.ts';
import { startDemo } from './testing/server.ts';

const { set } = Effect.runSync(generateFixtures(NOON, 1000));
const { red, blue, ending, bookingsOf } = bookingsAround(set);
const { access } = Bookings;
const caretaker = set.persons.find(({ role }) => role === 'caretaker')?.id ?? '';
const few = {
	...set,
	quotes: [],
	bookings: bookingsOf([
		ending(-80),
		ending(-40, { room: blue }),
		ending(-30, { hours: -1 }),
		ending(-30, { hours: 1 }),
		ending(-29),
		ending(-10, { room: blue }),
		ending(-10, { status: 'declined' }),
		ending(-1),
		ending(0, { hours: -1 / 60 }),
		ending(3)
	])
};

beforeEach(() => {
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.setSystemTime(NOON);
});
afterEach(() => {
	Object.assign(Object.getPrototypeOf(Bookings), { access });
	vi.useRealTimers();
});

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

type Session = Effect.Success<ReturnType<typeof visit>>;
type Options = NonNullable<Parameters<typeof visit>[1]>;

const opens = Effect.fn(function* (
	{ url }: { readonly url: string },
	page: string,
	{ cards = CARDS, ...options }: Options & { readonly cards?: readonly Admin.AnyCard[] } = {}
) {
	const session = yield* visit(url, {
		url: page,
		views: numbersPages(cards),
		wide: true,
		...options
	});
	yield* session.answered;
	return session;
});

const main = Locator.tag('main');
const cardAt = ({ title }: Admin.AnyMetric) =>
	Locator.make(`the card ${title}`, (root) =>
		Locator.all(root, Locator.tag('li')).filter((card) => Locator.textOf(card).startsWith(title))
	);
const cardOf = (session: Session, metric: Admin.AnyMetric) =>
	session.root
		.all(cardAt(metric))
		.map(Locator.textOf)[0]
		?.replace(Held.help ?? '', '');
const attrOf = (session: Session, target: Locator.Locator, name: string) => {
	const [node] = session.root.all(target);
	return node && 'attrs' in node ? node.attrs?.[name] : undefined;
};
const linkOf = (session: Session, metric: Admin.AnyMetric) =>
	attrOf(session, Locator.inside(cardAt(metric), Locator.tag('a')), 'href') as string | undefined;
const footOf = (session: Session) =>
	/(\d+ bookings?)(?:Rows per page|Page)/.exec(
		session.root.all(main).map(Locator.textOf).join('')
	)?.[1];
const tallies = (session: Session) => session.inputs('BookingTally');

const chart = HtmlLocator.role('slider');
const barsOf = Effect.fn(function* (session: Session) {
	const barAt = () => String(attrOf(session, chart, 'aria-valuetext'));
	yield* session.keydown(chart, 'Home');
	const bars = [barAt()];
	for (;;) {
		yield* session.keydown(chart, 'ArrowRight');
		if (barAt() === bars.at(-1)) return bars;
		bars.push(barAt());
	}
});
const sumOf = (bars: readonly string[]) =>
	bars.reduce((sum, bar) => sum + Number(/(\d+) bookings?$/.exec(bar)?.[1]), 0);

const numbers = button('Numbers');

test('a list without its period counts the last 30 days, and a click brings the list to this number', () =>
	run(
		Effect.gen(function* () {
			const session = yield* opens(yield* startDemo(few), '/bookings');
			expect(footOf(session)).toBe('10 bookings');
			expect(cardOf(session, EndedPerDay)).toMatch(
				/^Bookings ended, last 30 days\+150%.*5bookingsPrevious 2/
			);
			const [bars] = [yield* barsOf(session)];
			expect(bars).toHaveLength(30);
			expect(sumOf(bars)).toBe(5);
			yield* session.follow(linkOf(session, EndedPerDay) ?? '');
			yield* session.answered;
			expect(footOf(session)).toBe('5 bookings');
			expect(session.rows()).toHaveLength(5);
			expect(cardOf(session, EndedPerDay)).toContain('5bookingsPrevious');
			expect(linkOf(session, EndedPerDay)).toBeUndefined();
		})
	));

test('with the last 30 days in the list, card and foot say the same, from the first hour to a minute ago', () =>
	run(
		Effect.gen(function* () {
			const session = yield* opens(yield* startDemo(few), '/bookings?end=last+30+days');
			expect(footOf(session)).toBe('6 bookings');
			expect(cardOf(session, EndedPerDay)).toMatch(
				/^Bookings ended, last 30 days\+200%.*6bookingsPrevious 2/
			);
			const bars = yield* barsOf(session);
			expect(bars).toHaveLength(31);
			expect(bars[0]).toMatch(/, 1 booking$/);
			expect(sumOf(bars)).toBe(6);
			expect(linkOf(session, EndedPerDay)).toBeUndefined();
			yield* session.follow(linkOf(session, Held) ?? '');
			yield* session.answered;
			expect(footOf(session)).toBe('5 bookings');
			expect(cardOf(session, Held)).toContain('5bookingsPrevious 2');
		})
	));

test('a list without an end shows a plain number', () =>
	run(
		Effect.gen(function* () {
			const demo = yield* startDemo(few);
			for (const [end, count] of [
				['past', 9],
				['2026-12-25..', 5],
				['..2026-12-25', 7]
			] as const) {
				const session = yield* opens(demo, `/bookings?end=${end}`);
				expect(footOf(session)).toBe(`${count} bookings`);
				expect(cardOf(session, EndedPerDay)).toBe(`Bookings ended${count}bookings`);
				expect(session.root.all(chart)).toHaveLength(0);
				expect(tallies(session).every(({ trend }) => trend === undefined)).toBe(true);
			}
		})
	));

test('a span of days compares with the days before, with bars and without', () =>
	run(
		Effect.gen(function* () {
			const session = yield* opens(
				yield* startDemo(few),
				'/bookings?end=2026-12-25..2027-01-04&status=confirmed'
			);
			expect(footOf(session)).toBe('3 bookings');
			for (const metric of [EndedPerDay, Held])
				expect(cardOf(session, metric)).toMatch(/25 Dec 2026 to 4 Jan 2027.*3bookingsPrevious 0/);
			expect(yield* barsOf(session)).toHaveLength(11);
		})
	));

test('the entry of the card chooses the period that a list without one starts with', () =>
	run(
		Effect.gen(function* () {
			const demo = yield* startDemo(few);
			const startsWith = 'last 90 days' as const;
			const cards = [
				{ besideListOf: Bookings, metrics: [EndedPerDay], startsWith },
				{ onRecordsOf: Rooms, through: 'roomId', metrics: [HeldPerDay], startsWith }
			];
			const list = yield* opens(demo, '/bookings', { cards });
			expect(cardOf(list, EndedPerDay)).toMatch(/^Bookings ended, last 90 days.*9bookings/);
			expect(yield* barsOf(list)).toHaveLength(13);
			const record = yield* opens(demo, `/rooms/${red.value}`, { cards });
			expect(cardOf(record, HeldPerDay)).toMatch(/, last 90 days.*6bookings/);
		})
	));

test('the search and each filter of the list change the card', () =>
	run(
		Effect.gen(function* () {
			const demo = yield* startDemo(few);
			for (const [asked, count] of [
				[`search=${blue.label}`, 1],
				[`roomId=${red.value}`, 4],
				['status=declined', 1]
			] as const) {
				const session = yield* opens(demo, `/bookings?${asked}`);
				expect(cardOf(session, EndedPerDay)).toMatch(new RegExp(`(?<!\\d)${count}bookings?Prev`));
				yield* session.follow(linkOf(session, EndedPerDay) ?? '');
				yield* session.answered;
				expect(session.rows()).toHaveLength(count);
			}
		})
	));

test('a card keeps its own filter against another one in the list, and its link sets it', () =>
	run(
		Effect.gen(function* () {
			const session = yield* opens(
				yield* startDemo(few),
				'/bookings?end=last+30+days&status=declined'
			);
			expect(footOf(session)).toBe('1 booking');
			expect(cardOf(session, Held)).toContain('5bookingsPrevious');
			expect(linkOf(session, Held)).toContain('status=confirmed');
			yield* session.follow(linkOf(session, Held) ?? '');
			yield* session.answered;
			expect(footOf(session)).toBe('5 bookings');
		})
	));

test('a goal says how far the rows of the list are from it', () =>
	run(
		Effect.gen(function* () {
			const demo = yield* startDemo(few);
			const cards = [{ besideListOf: Bookings, metrics: [AllBookings] }];
			for (const [asked, head, foot] of [
				['', '200%10bookings', '5 above the goal'],
				['?status=declined', '20%1booking', '4 to go'],
				[`?end=last+30+days&roomId=${red.value}`, '100%5bookings', 'Goal reached']
			] as const) {
				const session = yield* opens(demo, `/bookings${asked}`, { cards });
				expect(cardOf(session, AllBookings)).toMatch(
					new RegExp(`^All bookings${head}of 5\\D*${foot}$`)
				);
			}
		})
	));

test('the cards of a room count its rows alone, and their links open these rows', () =>
	run(
		Effect.gen(function* () {
			const demo = yield* startDemo(few);
			const session = yield* opens(demo, `/rooms/${blue.value}`);
			expect(cardOf(session, HeldPerDay)).toMatch(/, last 30 days.*1bookingPrevious 1/);
			expect(cardOf(session, RepairCost)).toMatch(/of 10,000/);
			const href = linkOf(session, HeldPerDay) ?? '';
			const list = yield* opens(demo, href);
			expect(list.rows()).toHaveLength(1);
			expect(list.rows()[0]).toContain(blue.label);
		})
	));

test('a person without the right to the counted records has no card and asks for none', () =>
	run(
		Effect.gen(function* () {
			const session = yield* opens(yield* startDemo(few), `/rooms/${red.value}`, {
				person: caretaker
			});
			expect(cardOf(session, RepairCost)).toBeDefined();
			expect(cardOf(session, HeldPerDay)).toBeUndefined();
			expect(tallies(session)).toEqual([]);
		})
	));

test('a card whose field is hidden from a person is absent, and the button with the last card', () =>
	run(
		Effect.gen(function* () {
			const hidden = ({ person }: { readonly person: { readonly id: string } }) =>
				person.id !== '1';
			Object.assign(Object.getPrototypeOf(Bookings), { access: { end: { hidden } } });
			const session = yield* opens(yield* startDemo(few), '/bookings', { person: '10' });
			expect(session.rows()).toHaveLength(10);
			expect(session.root.all(numbers)).toHaveLength(0);
			expect(tallies(session)).toEqual([]);
		})
	));

test('a lens has the cards whose filters it offers, and without one it asks for nothing', () =>
	run(
		Effect.gen(function* () {
			const demo = yield* startDemo(few);
			const overdue = yield* opens(demo, '/overdue');
			expect(cardOf(overdue, InternalCost)).toMatch(/of 10,000/);
			expect(overdue.inputs('RepairTally').map(({ lens }) => lens)).toEqual(['Overdue']);
			const archived = yield* opens(demo, '/archived-by-me');
			expect(archived.root.all(numbers)).toHaveLength(0);
			expect(archived.inputs('RepairTally')).toEqual([]);
		})
	));

test('the page keeps a closed column for the person, and a closed column asks for nothing', () =>
	run(
		Effect.gen(function* () {
			const demo = yield* startDemo(few);
			const store = Effect.runSync(
				Effect.scoped(
					Effect.map(Layer.build(KeyValueStore.layerMemory), (context) =>
						Effect.runSync(Effect.provideContext(KeyValueStore.KeyValueStore, context))
					)
				)
			);
			const first = yield* opens(demo, '/bookings', { store });
			expect(attrOf(first, numbers, 'aria-expanded')).toBe('true');
			yield* first.click(numbers);
			yield* first.answered;
			expect(cardOf(first, EndedPerDay)).toBeUndefined();
			const again = yield* opens(demo, '/bookings', { store });
			expect(attrOf(again, numbers, 'aria-expanded')).toBe('false');
			expect(tallies(again)).toEqual([]);
			const other = yield* opens(demo, '/bookings', { store, person: '10' });
			expect(cardOf(other, EndedPerDay)).toBeDefined();
		})
	));

test('a narrow page asks for the numbers when a person opens them', () =>
	run(
		Effect.gen(function* () {
			const session = yield* opens(yield* startDemo(few), '/bookings', { wide: false });
			expect(attrOf(session, numbers, 'aria-expanded')).toBe('false');
			expect(tallies(session)).toEqual([]);
			yield* session.click(numbers);
			yield* session.answered;
			expect(attrOf(session, numbers, 'aria-expanded')).toBe('true');
			expect(cardOf(session, EndedPerDay)).toContain('5bookings');
			yield* session.click(button('Close'));
			yield* session.answered;
			expect(attrOf(session, numbers, 'aria-expanded')).toBe('false');
		})
	));

test('the rows and the foot stand while a card waits, and a missing number leaves both in place', () =>
	run(
		Effect.gen(function* () {
			let fails = true;
			const answered = (body: string, tag: string) =>
				fails && tag === 'BookingTally' ? body.replace(/"figure":\{.*?\]\},?/, '') : body;
			const session = yield* opens(yield* startDemo(few), '/bookings', {
				wide: false,
				changed: { answered }
			});
			const late = yield* session.delayNext('BookingTally');
			yield* session.setWide(true);
			yield* session.until(late.caught);
			expect(session.rows()).toHaveLength(10);
			expect(footOf(session)).toBe('10 bookings');
			yield* late.release;
			yield* session.answered;
			expect(cardOf(session, EndedPerDay)).toMatch(/This number did not arriveTry again$/);
			expect(footOf(session)).toBe('10 bookings');
			fails = false;
			yield* session.click(Locator.inside(cardAt(EndedPerDay), button('Try again')));
			yield* session.answered;
			expect(cardOf(session, EndedPerDay)).toContain('5bookingsPrevious');
		})
	));

test('a list without cards has no button and asks for no number', () =>
	run(
		Effect.gen(function* () {
			const demo = yield* startDemo(few);
			const cards = [{ besideListOf: Repairs, metrics: [InternalCost] }];
			const session = yield* opens(demo, '/bookings', { cards });
			expect(session.root.all(numbers)).toHaveLength(0);
			expect(tallies(session)).toEqual([]);
			expect(session.rows()).toHaveLength(10);
		})
	));
