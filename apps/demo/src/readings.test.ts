import * as Effect from 'effect/Effect';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { visit } from './testing/app.ts';
import { openShop } from './testing/shop.ts';

vi.hoisted(() => {
	process.env['TZ'] = 'Pacific/Kiritimati';
});

beforeEach(() => {
	vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2027-01-05T14:00+14:00') });
});
afterEach(() => void vi.useRealTimers());

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

type Session = Effect.Success<ReturnType<typeof visit>>;

const SALES = [
	['2027-01-05T09:30+14:00', 12],
	['2026-12-31T23:00+14:00', 20],
	['2027-01-05T08:00+14:00', 9],
	['2027-01-04T13:00+14:00', 6],
	['2027-01-04T15:00+14:00', 7],
	[null, 99]
] as const;

const opened = Effect.gen(function* () {
	const { client, views } = yield* openShop;
	const suppliers = yield* Effect.forEach(['mill', 'forge'], (id) =>
		client.CreateSupplier({ id, name: id, email: null })
	);
	const sales = yield* Effect.forEach(SALES, ([at, price], index) =>
		client.CreateProduct({
			id: `p${index}`,
			name: `Product ${index}`,
			sku: `p${index}`,
			price,
			supplierId: 'mill',
			soldAt: at === null ? null : Date.parse(at)
		})
	);
	const atLeast = [...suppliers, ...sales].flatMap(({ commits }) => commits);
	yield* client.ProductCount({ search: '', filters: {} }, { atLeast });
	yield* client.SupplierCount({ search: '', filters: {} }, { atLeast });
	return Effect.fn(function* (url: string) {
		const session = yield* visit('', { url, views, measured: true });
		yield* session.answered;
		return session;
	});
});

const cardOf = (session: Session, title: string) =>
	session.root
		.all(Locator.inside(Locator.tag('main'), Locator.tag('li')))
		.map(Locator.textOf)
		.find((text) => text.startsWith(title))
		?.slice(title.length);
const chart = HtmlLocator.role('slider');
const attrOf = (session: Session, name: string) => {
	const [node] = session.root.all(chart);
	return node && 'attrs' in node ? String(node.attrs?.[name]) : undefined;
};

test('a record draws each reading with its time, and stands outside the period', () =>
	run(
		Effect.gen(function* () {
			const visits = yield* opened;
			const mill = yield* visits('/suppliers/mill');
			expect(cardOf(mill, 'Price of each sale')).toMatch(/^€12.00/);
			expect(attrOf(mill, 'aria-label')).toBe('Price of each sale, each reading');
			yield* mill.keydown(chart, 'Home');
			const bars = [attrOf(mill, 'aria-valuetext')];
			while (bars.length < SALES.length - 1) {
				yield* mill.keydown(chart, 'ArrowRight');
				bars.push(attrOf(mill, 'aria-valuetext'));
			}
			expect(bars.map((bar) => bar?.replace(/\s/g, ' '))).toEqual([
				'Dec 31, 2026, 11:00 PM, €20.00',
				'Jan 4, 2027, 1:00 PM, €6.00',
				'Jan 4, 2027, 3:00 PM, €7.00',
				'Jan 5, 2027, 8:00 AM, €9.00',
				'Jan 5, 2027, 9:30 AM, €12.00'
			]);
		})
	));

test('the last value of today stands beside the one that was the last at this time yesterday', () =>
	run(
		Effect.gen(function* () {
			const visits = yield* opened;
			const mill = yield* visits('/suppliers/mill');
			expect(cardOf(mill, 'Last price')).toBe(', today+100%€12.00Previous €6.00');
		})
	));

test('a record without a reading says so', () =>
	run(
		Effect.gen(function* () {
			const visits = yield* opened;
			const forge = yield* visits('/suppliers/forge');
			expect(cardOf(forge, 'Price of each sale')).toBe('-No products');
			expect(cardOf(forge, 'Last price')).toBe(', today-Previous -');
		})
	));
