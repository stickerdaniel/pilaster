import * as Effect from 'effect/Effect';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { afterEach, expect, test, vi } from 'vitest';
import { generateFixtures } from './fixtures.ts';
import { Rooms } from './rooms/Rooms.ts';
import { button, visit } from './testing/app.ts';
import { openForms } from './testing/forms.ts';
import { startDemo } from './testing/server.ts';

const { set } = Effect.runSync(generateFixtures(Date.UTC(2027, 0, 4, 12), 1000));
const { access } = Rooms;
const RECEPTION = '10';
const anyLimit = HtmlLocator.role('button', { name: /^Remove the filter/ });

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

afterEach(() => {
	vi.unstubAllEnvs();
	Object.assign(Object.getPrototypeOf(Rooms), { access });
});

type Repair = (typeof set.repairs)[number];
const within = (from: number, value: number | null, to: number) =>
	value !== null && from <= value && value <= to;
const repairs = set.repairs.filter(({ archived }) => !archived);

test.each<[string, string, (repair: Repair) => boolean]>([
	['cost=50..100', 'Cost in coins: 50 to 100', ({ cost }) => within(50, cost, 100)],
	['cost=50..', 'Cost in coins: from 50', ({ cost }) => within(50, cost, Infinity)],
	['cost=..60', 'Cost in coins: up to 60', ({ cost }) => within(0, cost, 60)],
	['cost=', 'Cost in coins: none', ({ cost }) => cost === null],
	[
		'due=2027-01-01..2027-01-20',
		'Due on: 1 to 20 Jan 2027',
		({ due }) => due !== null && due >= '2027-01-01' && due <= '2027-01-20'
	],
	['due=', 'Due on: none', ({ due }) => due === null],
	[
		'description=THE+DOOR',
		'Description: contains "THE DOOR"',
		({ description }) => description.toLowerCase().includes('the door')
	],
	['description=', 'Description: none', ({ description }) => description === ''],
	['cost=..', 'Cost in coins: has a value', ({ cost }) => cost !== null],
	['due=..', 'Due on: has a value', ({ due }) => due !== null],
	['description=..', 'Description: has a value', ({ description }) => description !== ''],
	['trades=locks', 'Trades: Locks', ({ trades }) => trades.includes('locks')],
	[
		'trades=locks&trades=painting',
		'Trades: Locks or Painting',
		({ trades }) => trades.includes('locks') || trades.includes('painting')
	],
	['trades=', 'Trades: none', ({ trades }) => trades.length === 0],
	['tags=..', 'Tags: has a value', ({ tags }) => tags.length > 0]
])('%s lists its repairs, and a chip names the filter and removes it', (query, name, holds) =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(set);
			const list = yield* visit(url, { url: `/repairs?${query}&page_size=100` });
			yield* list.answered;
			const count = repairs.filter(holds).length;
			expect([0, repairs.length]).not.toContain(count);
			expect(list.rows()).toHaveLength(count);
			yield* list.expect(button(name)).toExist();
			yield* list.click(button(`Remove the filter ${name}`));
			yield* list.answered;
			expect(list.history.current().url).toBe('/repairs?page_size=100');
			expect(list.rows()).toHaveLength(repairs.length);
			yield* list.expect(anyLimit).toBeAbsent();
		})
	)
);

test('a list by "has a value" shows its rows and no warning', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(set);
			const located = set.rooms.filter(({ locationId }) => locationId !== null).length;
			expect([0, set.rooms.length]).not.toContain(located);
			const rooms = yield* visit(url, { url: '/rooms?locationId=..&page_size=100' });
			yield* rooms.answered;
			expect(rooms.rows()).toHaveLength(located);
			yield* rooms.expect(HtmlLocator.role('alert')).toBeAbsent();
			yield* rooms.expect(button('Location: has a value')).toExist();
			const withParts = repairs.filter(({ partIds }) => partIds.length > 0).length;
			expect([0, repairs.length]).not.toContain(withParts);
			const list = yield* visit(url, { url: '/repairs?partIds=..&page_size=100' });
			yield* list.answered;
			expect(list.rows()).toHaveLength(withParts);
			yield* list.expect(HtmlLocator.role('alert')).toBeAbsent();
			yield* list.expect(button('Parts: has a value')).toExist();
		})
	));

test('a span of days covers the days of the person, and a broken one shows every record', () =>
	run(
		Effect.gen(function* () {
			vi.stubEnv('TZ', 'Europe/Berlin');
			const { client, visit } = yield* openForms;
			const sent = yield* Effect.forEach(
				[
					['Early', '2026-03-28T22:59:59.999Z'],
					['First', '2026-03-28T23:00:00Z'],
					['Last', '2026-03-29T21:59:59.999Z'],
					['Tomorrow', '2026-03-29T22:00:00Z'],
					['Never', null]
				] as const,
				([museum, due]) =>
					client.CreateLoan({
						id: museum,
						museum,
						due: due && Date.parse(due),
						exhibitId: null
					})
			);
			const atLeast = sent.flatMap(({ commits }) => commits);
			yield* client.LoanCount({ search: '', filters: {} }, { atLeast });
			for (const [query, name, museums] of [
				['2026-03-29..2026-03-29', 'Due back: 29 Mar 2026', ['First', 'Last']],
				['2026-03-29..', 'Due back: from 29 Mar 2026', ['First', 'Last', 'Tomorrow']],
				['last+7+days&due=..2026-03-28', 'Due back: Last 7 days or up to 28 Mar 2026', ['Early']]
			] as const) {
				const list = yield* visit(`/loans?due=${query}`);
				yield* list.expect(button(`Remove the filter ${name}`)).toExist();
				expect(list.rows().map((row) => /^[A-Z][a-z]+/.exec(row)?.[0])).toEqual(museums);
			}
			const board = yield* visit('/returns');
			yield* board.expect(Locator.tag('main')).toHaveText(/Due in the night2(?!\d)/);
			const [card] = board.root.all(HtmlLocator.role('link', { name: 'Due in the night' }));
			yield* board.follow(card && 'attrs' in card ? String(card.attrs?.['href']) : '');
			yield* board.answered;
			expect(board.history.current().url).toBe('/loans?due=2026-03-29..2026-03-29');
			expect(board.rows()).toHaveLength(2);
			const broken = yield* visit('/loans?due=2026-02-30..');
			expect(broken.rows()).toHaveLength(5);
			yield* broken.expect(anyLimit).toBeAbsent();
		})
	));

test('a person from whom the rate is hidden has no filter by it, in the bar or in a request', () =>
	run(
		Effect.gen(function* () {
			const closed = {
				hidden: ({ person }: { person: { role: string } }) => person.role !== 'office'
			};
			Object.assign(Object.getPrototypeOf(Rooms), { access: { rate: closed } });
			const { url } = yield* startDemo(set);
			const name = 'Remove the filter Coins per hour: 9 to 12';
			const office = yield* visit(url, { url: '/rooms?rate=9..12' });
			yield* office.answered;
			yield* office.expect(button(name)).toExist();
			const reception = yield* visit(url, { person: RECEPTION, url: '/rooms?rate=9..12' });
			yield* reception.answered;
			yield* reception.expect(anyLimit).toBeAbsent();
			expect(reception.history.current().url).toBe('/rooms');
			expect(reception.inputs('RoomPage')).not.toHaveLength(0);
			for (const { filters } of reception.inputs('RoomPage')) expect(filters).toEqual({});
		})
	));
