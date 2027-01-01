import { join } from 'node:path';
import * as Effect from 'effect/Effect';
import type * as Layer from 'effect/Layer';
import type * as Scope from 'effect/Scope';
import { afterEach, expect, test, vi } from 'vitest';
import type { AnyMetric } from '#repo/core';
import { countedBy } from '#repo/core/internal';

const EXAMPLE = join(import.meta.dirname, '../../../examples/sales/src');
const ORDERS = 402;

type Live = Layer.Layer<never>;
type Sent = (input: object) => Effect.Effect<unknown, { readonly _tag: string }>;
interface Client {
	readonly CreateProduct: Sent;
	readonly UpdateProduct: Sent;
	readonly CreateCoupon: Sent;
	readonly CouponCount: Sent;
	readonly OrderCount: (asked: object) => Effect.Effect<number>;
	readonly OrderTally: (
		asked: object
	) => Effect.Effect<{ readonly figure?: { readonly now: number | null } }>;
}
interface Example {
	readonly ShopLive: Live;
	readonly ShopApi: { readonly clientInProcess: Effect.Effect<Client, never, Scope.Scope> };
	readonly openSession: (person: string) => string;
	readonly withToken: (token: Effect.Effect<string>) => Live;
	readonly stock: Effect.Effect<void, never, Scope.Scope>;
	readonly Income: AnyMetric;
	readonly IncomePerDay: AnyMetric;
}

const loadExample = async (): Promise<Example> => {
	const files = ['routes.ts', 'shop.ts', 'sign-in.ts', 'session.ts', 'stock.ts', 'sales.ts'];
	return Object.assign(
		{},
		...(await Promise.all(files.map((file) => import(join(EXAMPLE, file)))))
	);
};

const clientOf = ({ ShopApi, openSession, withToken }: Example, person: string) =>
	ShopApi.clientInProcess.pipe(Effect.provide(withToken(Effect.succeed(openSession(person)))));

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllEnvs();
});

test('the two cards of the income say the same sum at any hour', async () => {
	vi.useFakeTimers({ toFake: ['Date'], now: Date.UTC(2026, 11, 31, 23, 30) });
	const example = await loadExample();
	const { Income, IncomePerDay } = example;
	const said = Effect.gen(function* () {
		yield* example.stock;
		const ada = yield* clientOf(example, 'ada');
		yield* ada
			.OrderCount({ search: '', filters: {} })
			.pipe(Effect.delay('10 millis'), Effect.repeat({ until: (count) => count === ORDERS }));
		const sumOf = (metric: AnyMetric) =>
			Effect.map(ada.OrderTally(countedBy(metric, 'last 30 days')), ({ figure }) => figure?.now);
		return yield* Effect.forEach(
			[
				['00:30', 'Europe/Berlin'],
				['09:00', 'Australia/Darwin'],
				['23:30', 'Europe/London']
			] as const,
			Effect.fn(function* ([time, zone]) {
				vi.stubEnv('TZ', zone);
				const here = new Date().toLocaleTimeString('sv', { timeStyle: 'short' });
				expect(here).toBe(time);
				return [time, yield* sumOf(Income), yield* sumOf(IncomePerDay)];
			})
		);
	});
	expect(
		await Effect.runPromise(said.pipe(Effect.provide(example.ShopLive), Effect.scoped))
	).toEqual([
		['00:30', 48_253.5, 48_253.5],
		['09:00', 48_253.5, 48_253.5],
		['23:30', 48_253.5, 48_253.5]
	]);
});

test('the office changes a price and the coupons, the warehouse the stock', async () => {
	const example = await loadExample();
	const lamp = {
		id: 'lamp',
		name: 'Lamp',
		sku: 'DE-1',
		category: 'desk',
		price: 129,
		stock: 4,
		supplier: 'Oak & Oak',
		weight: 900,
		description: '',
		state: 'draft'
	};
	const coupon = { id: 'spring', code: 'SPRING', percent: 5, state: 'active' };
	const said = Effect.gen(function* () {
		const ada = yield* clientOf(example, 'ada');
		const grace = yield* clientOf(example, 'grace');
		const answerOf = (sent: ReturnType<Sent>) =>
			Effect.match(sent, { onSuccess: () => 'done', onFailure: ({ _tag }) => _tag });
		const change = (revision: number, changes: object) => ({ id: 'lamp', revision, changes });
		return yield* Effect.forEach(
			[
				grace.CreateProduct(lamp),
				grace.UpdateProduct(change(1, { stock: 3 })),
				grace.UpdateProduct(change(2, { price: 99 })),
				ada.UpdateProduct(change(2, { price: 99 })),
				grace.CreateCoupon(coupon),
				grace.CouponCount({ search: '', filters: {} }),
				ada.CreateCoupon(coupon)
			],
			answerOf
		);
	});
	expect(
		await Effect.runPromise(said.pipe(Effect.provide(example.ShopLive), Effect.scoped))
	).toEqual(['done', 'done', 'FieldClosed', 'done', 'NotAllowed', 'NotAllowed', 'done']);
});
