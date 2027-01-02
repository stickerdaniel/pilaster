import type * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import type { Scope } from 'effect/Scope';
import { databaseForgettingRuns, eventually } from './erasing.ts';
import { SECRET } from './shop.ts';
import { openSupplying, type OpenSupplying } from './supplies.ts';

type Serving = NonNullable<Parameters<typeof openSupplying>[0]>;

export const openSupplies = databaseForgettingRuns<
	Omit<Serving, 'store' | 'host'>,
	OpenSupplying,
	unknown
>(openSupplying as never);
export type Supplies = Effect.Success<ReturnType<typeof openSupplies>>;
export type Client = OpenSupplying['ada'];
export type Scenario<A, E> = (database: Supplies) => Effect.Effect<A, E, Scope>;

const LISTING = {
	search: '',
	filters: {},
	sort: { by: 'id', descending: false },
	take: 100,
	after: null
} as const;

export const NOTE = `Only for ${SECRET}`;

export const fill = Effect.fn(function* (
	client: Client,
	suppliers: readonly string[] = ['acme', 'brio', 'coop']
) {
	yield* client.CreateProduct({ id: 'mug', name: 'Mug' });
	yield* client.CreateProduct({ id: 'cap', name: 'Cap' });
	yield* Effect.forEach(
		suppliers,
		(id) => client.CreateSupplier({ id, name: `Supplier ${id}`, secret: false }),
		{ concurrency: 8, discard: true }
	);
});

export const add = (client: Client, product: string, ...supplier: readonly string[]) =>
	client.AddSupply({ product: [product], supplier, cost: 12, note: NOTE });

export const deletes = Effect.fn(function* (client: Client, id: string) {
	yield* client.ArchiveProduct({ id });
	yield* client.DeleteProduct({ id });
});

export const isGone = (client: Client, id: string, patience?: `${number} seconds`) =>
	eventually(
		Effect.map(client.ProductDetails({ id }), (found) => found?.deletion?.state),
		(state) => state === 'finished',
		patience
	);

export const linkedIn = (client: Client) =>
	Effect.map(client.SupplyPage(LISTING), ({ entries }) => entries.map(({ record }) => record.id));

export const imported = Effect.fnUntraced(function* (
	{ here, SupplyRecord }: Pick<OpenSupplying, 'here' | 'SupplyRecord'>,
	supplier: string,
	...then: ReadonlyArray<'remove'>
) {
	const id = `mug:${supplier}`;
	const record = { id, product: 'mug', supplier, cost: 12, note: NOTE, revision: 1 };
	const by = { id: 'old', name: 'Old system' };
	const hosts = yield* here(
		SupplyRecord as unknown as Context.Key<
			never,
			{
				readonly import: (
					id: string,
					events: readonly unknown[],
					options: { readonly commandId: string; readonly expectedVersion: number }
				) => Effect.Effect<unknown, unknown>;
			}
		>
	);
	const events = [
		new SupplyRecord.Added({ record, by }),
		...then.map(() => new SupplyRecord.Removed({ record: { ...record, revision: 2 }, by }))
	];
	yield* Effect.orDie(hosts.import(id, events, { commandId: `old ${id}`, expectedVersion: 0 }));
});
