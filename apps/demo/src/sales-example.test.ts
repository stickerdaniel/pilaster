import { join } from 'node:path';
import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import type * as Scope from 'effect/Scope';
import { afterEach, expect, test, vi } from 'vitest';
import type { AnyMetric } from '#repo/core';
import { countedBy } from '#repo/core/internal';
import { RecordStore } from '#repo/source-domain';

const EXAMPLE = join(import.meta.dirname, '../../../examples/sales/src');
const ORDERS = 402;

type Live = Layer.Layer<never>;
interface Ada {
	readonly OrderCount: (asked: object) => Effect.Effect<number>;
	readonly OrderTally: (
		asked: object
	) => Effect.Effect<{ readonly figure?: { readonly now: number | null } }>;
}
interface Example {
	readonly resources: { readonly guards: Live; readonly layer: Live };
	readonly Shop: { readonly layer: (rows: Live) => Live };
	readonly ShopApi: { readonly clientInProcess: Effect.Effect<Ada, never, Scope.Scope> };
	readonly PeopleLive: Live;
	readonly SignedInLive: Live;
	readonly openSession: (person: string) => string;
	readonly withToken: (token: Effect.Effect<string>) => Live;
	readonly stock: Effect.Effect<void, never, Scope.Scope>;
	readonly Income: AnyMetric;
	readonly IncomePerDay: AnyMetric;
}

const loadExample = async (): Promise<Example> => {
	const files = ['shop.ts', 'people.ts', 'sign-in.ts', 'session.ts', 'stock.ts', 'sales.ts'];
	return Object.assign(
		{},
		...(await Promise.all(files.map((file) => import(join(EXAMPLE, file)))))
	);
};

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllEnvs();
});

test('the two cards of the income say the same sum at any hour', async () => {
	vi.useFakeTimers({ toFake: ['Date'], now: Date.UTC(2026, 11, 31, 23, 30) });
	const { resources, Shop, ShopApi, Income, IncomePerDay, ...example } = await loadExample();
	const live = resources.guards.pipe(
		Layer.provideMerge(Shop.layer(resources.layer)),
		Layer.provide([Domain.InMemory, RecordStore.layerMemory]),
		Layer.provide(example.PeopleLive),
		Layer.provideMerge(example.SignedInLive)
	);
	const said = Effect.gen(function* () {
		yield* example.stock;
		const token = Effect.succeed(example.openSession('ada'));
		const ada = yield* ShopApi.clientInProcess.pipe(Effect.provide(example.withToken(token)));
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
	expect(await Effect.runPromise(said.pipe(Effect.provide(live), Effect.scoped))).toEqual([
		['00:30', 48_253.5, 48_253.5],
		['09:00', 48_253.5, 48_253.5],
		['23:30', 48_253.5, 48_253.5]
	]);
});
