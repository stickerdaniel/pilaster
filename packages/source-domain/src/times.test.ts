import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Layer from 'effect/Layer';
import * as Schema from 'effect/Schema';
import * as Scope from 'effect/Scope';
import { SqlClient } from 'effect/sql/SqlClient';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { Parts } from '#repo/core';
import { RecordStore } from './index.ts';
import { openRows } from './reader.ts';
import { startPostgres } from './testing/postgres.ts';
import { openShop } from './testing/shop.ts';
import { openSupplying } from './testing/supplies.ts';
import { MayBorrow, Records } from './testing/workshop.ts';

const scope = Scope.makeUnsafe();
let database: Effect.Success<typeof startPostgres>;
beforeAll(async () => {
	database = await Effect.runPromise(Effect.provideService(startPostgres, Scope.Scope, scope));
}, 120_000);
afterAll(() => Effect.runPromise(Scope.close(scope, Exit.void)));

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

const later = <A, E, R>(change: Effect.Effect<A, E, R>) =>
	Effect.tap(change, () => Effect.sleep('5 millis'));

const listing = (by: 'createdAt' | 'changedAt' | 'id', descending = true) =>
	({
		search: '',
		filters: { archived: [true, false] },
		sort: { by, descending },
		take: 25,
		after: null
	}) as const;

const customer = (id: string) => ({ id, name: id, note: '', hidden: false });

describe.each(['memory', 'Postgres'] as const)('the times of a record in %s', (kind) => {
	const store = Effect.suspend(() =>
		kind === 'memory'
			? Effect.succeed(RecordStore.layerMemory)
			: Effect.map(database.emptyDatabase, ({ store }) => Layer.orDie(store))
	);
	const opened = Effect.flatMap(store, (store) => openShop({ store }));

	test('the list says when a record was made and last changed, as its history does, and sorts by both', () =>
		run(
			Effect.gen(function* () {
				const { ada } = yield* opened;
				yield* later(ada.CreateCustomer(customer('first')));
				yield* later(ada.CreateCustomer(customer('second')));
				yield* later(ada.UpdateCustomer({ id: 'first', revision: 1, changes: { note: 'called' } }));
				yield* later(ada.CreateCustomer(customer('third')));
				yield* later(ada.ArchiveCustomer({ id: 'first' }));
				const { commits: atLeast } = yield* ada.RestoreCustomer({ id: 'first' });
				const read = (by: 'createdAt' | 'changedAt') =>
					Effect.map(ada.CustomerPage(listing(by), { atLeast }), ({ entries }) =>
						entries.map(({ record }) => record)
					);
				const made = yield* read('createdAt');
				expect(made.map(({ id }) => id)).toEqual(['third', 'second', 'first']);
				const changed = yield* read('changedAt');
				expect(changed.map(({ id }) => id)).toEqual(['first', 'third', 'second']);
				for (const { id, createdAt, changedAt } of made) {
					const found = yield* ada.CustomerDetails({ id }, { atLeast });
					expect(createdAt).toBe(found?.history.at(-1)?.at);
					expect(changedAt).toBe(found?.history[0]?.at);
					expect(found?.record).toMatchObject({ createdAt, changedAt });
				}
			})
		));

	test('a row without a time of its creation stands at the end in both directions, on one page', () =>
		run(
			Effect.gen(function* () {
				const { ada, here, Customers } = yield* opened;
				for (const id of ['a', 'd', 'c']) yield* later(ada.CreateCustomer(customer(id)));
				const { commits: atLeast } = yield* ada.CreateCustomer(customer('e'));
				yield* ada.CustomerPage(listing('id'), { atLeast });
				const table = yield* here(openRows(Customers.reading.listed));
				yield* table.write(
					['b', 'f', 'g'].map((id) => ({
						id,
						row: { ...customer(id), revision: 2, archived: false, changedAt: 5 },
						stream: `Customer/${id}`,
						seq: 2
					}))
				);
				for (const [descending, order] of [
					[true, ['e', 'c', 'd', 'a', 'g', 'f', 'b']],
					[false, ['a', 'd', 'c', 'e', 'b', 'f', 'g']]
				] as const) {
					const { entries } = yield* ada.CustomerPage(listing('createdAt', descending));
					expect(entries.map(({ record }) => record.id)).toEqual(order);
					expect(entries.at(-1)?.record).not.toHaveProperty('createdAt');
					for (const take of [1, 2, 3, 5]) {
						const page = (after: Parameters<typeof table.page>[2]) =>
							table.page({ where: {} }, { by: 'createdAt', descending }, after, take);
						const down: string[] = [];
						let read = yield* page(null);
						down.push(...read.entries.map(({ id }) => id));
						while (read.next !== null) {
							read = yield* page(read.next);
							down.push(...read.entries.map(({ id }) => id));
						}
						expect(down).toEqual(order);
						const up = read.entries.map(({ id }) => id);
						while (read.before !== null) {
							read = yield* page({ before: read.before });
							up.unshift(...read.entries.map(({ id }) => id));
						}
						expect(up).toEqual(order);
					}
				}
			})
		));

	test('a link that is made anew begins on that day, for each person who sees it', () =>
		run(
			Effect.gen(function* () {
				const { ada, as } = yield* Effect.flatMap(store, (store) => openSupplying({ store }));
				const lea = yield* as('lea');
				yield* ada.CreateProduct({ id: 'mug', name: 'Mug' });
				yield* ada.CreateSupplier({ id: 'acme', name: 'ACME', secret: false });
				const ends = { product: ['mug'], supplier: ['acme'] };
				yield* later(ada.AddSupply({ ...ends, cost: 500 }));
				yield* later(ada.RemoveSupply({ id: 'mug:acme' }));
				yield* later(ada.AddSupply({ ...ends, cost: 5 }));
				const { commits: atLeast } = yield* ada.UpdateSupply({
					id: 'mug:acme',
					revision: 3,
					changes: { cost: 6 }
				});
				for (const client of [ada, lea]) {
					const { entries } = yield* client.SupplyPage(
						{
							search: '',
							filters: {},
							sort: { by: 'createdAt', descending: true },
							take: 25,
							after: null
						},
						{ atLeast }
					);
					const [row] = entries.map(({ record }) => record);
					const found = yield* client.SupplyDetails({ id: 'mug:acme' }, { atLeast });
					const [updated, added] = found?.history ?? [];
					expect(row).toMatchObject({ createdAt: added?.at, changedAt: updated?.at });
					expect(found?.record).toMatchObject({ createdAt: added?.at, changedAt: updated?.at });
				}
			})
		));
});

test('a person from whom a change is hidden reads when the record changed, and not what', () =>
	run(
		Effect.gen(function* () {
			const { ada, as } = yield* openSupplying();
			const zoe = yield* as('zoe');
			yield* ada.CreateProduct({ id: 'mug', name: 'Mug' });
			yield* ada.CreateSupplier({ id: 'acme', name: 'ACME', secret: false });
			yield* later(ada.AddSupply({ product: ['mug'], supplier: ['acme'], cost: 5 }));
			const { commits: atLeast } = yield* ada.UpdateSupply({
				id: 'mug:acme',
				revision: 1,
				changes: { note: 'Zanzibar' }
			});
			const found = yield* zoe.SupplyDetails({ id: 'mug:acme' }, { atLeast });
			expect(found?.record).toMatchObject({ changedAt: found?.history[0]?.at, revision: 2 });
			expect(found?.record.changedAt).toBeGreaterThan(found?.record.createdAt ?? Infinity);
			expect(JSON.stringify(found)).not.toContain('Zanzibar');
		})
	));

test('a record that was deleted for good leaves no time in its table', () =>
	run(
		Effect.gen(function* () {
			const { client, store } = yield* database.emptyDatabase;
			const { ada } = yield* openShop({ store: Layer.orDie(store) });
			yield* ada.CreateCustomer(customer('mug'));
			yield* ada.CreateCustomer(customer('cap'));
			yield* ada.ArchiveCustomer({ id: 'mug' });
			const { commits: atLeast } = yield* ada.DeleteCustomer({ id: 'mug' });
			yield* ada.CustomerPage(listing('id'), { atLeast });
			const sql = yield* Effect.provide(SqlClient, yield* Layer.build(client));
			const rows = yield* sql`SELECT "id" FROM "Customers"
				WHERE "value.createdAt" IS NOT NULL OR "value.changedAt" IS NOT NULL
					OR "sort.createdAt" IS NOT NULL OR "sort.changedAt" IS NOT NULL`;
			expect(rows).toEqual([{ id: 'cap' }]);
			const found = yield* ada.CustomerDetails({ id: 'mug' }, { atLeast });
			expect(found?.record).toEqual({ id: 'mug' });
		})
	));

test('a record that its table missed has no time of its creation in the list, and never a wrong one', () =>
	run(
		Effect.gen(function* () {
			const { client, store } = yield* database.emptyDatabase;
			const { ada } = yield* openShop({ store: Layer.orDie(store) });
			const { commits: made } = yield* later(ada.CreateCustomer(customer('mug')));
			yield* ada.CustomerPage(listing('id'), { atLeast: made });
			const sql = yield* Effect.provide(SqlClient, yield* Layer.build(client));
			yield* sql`DELETE FROM "Customers"`;
			const change = { id: 'mug', revision: 1, changes: { note: 'called' } };
			const { commits: atLeast } = yield* ada.UpdateCustomer(change);
			const { entries } = yield* ada.CustomerPage(listing('createdAt'), { atLeast });
			const found = yield* ada.CustomerDetails({ id: 'mug' }, { atLeast });
			const [updated, created] = found?.history ?? [];
			expect(entries[0]?.record).toMatchObject({ id: 'mug', changedAt: updated?.at });
			expect(entries[0]?.record).not.toHaveProperty('createdAt');
			expect(found?.record).toMatchObject({ createdAt: created?.at, changedAt: updated?.at });
		})
	));

test.each(['createdAt', 'changedAt'])('an own field %s stops the start and is named', (name) => {
	expect(() =>
		Records.Aggregate('Notice', {
			schema: Schema.Struct({ id: Schema.String, [name]: Schema.String }) as never,
			right: MayBorrow
		} as never)
	).toThrow(
		`The aggregate keeps the field ${name} itself, so leave it out of the schema or give yours another name`
	);
});

test('a field with follows stops the start of a generated resource and is named', () => {
	const Shelf = Schema.Struct({ id: Schema.String });
	class ShelfRecord extends Records.Aggregate('Shelf', { schema: Shelf, right: MayBorrow }) {}
	const following = Schema.String.annotate({
		admin: { relation: () => ShelfRecord.schema, follows: ['roomId'] }
	});
	const opened = (name: string, fields: Schema.Struct.Fields) => () =>
		Records.Resource(`${name}s`, {
			from: Records.Aggregate(name, {
				schema: Schema.Struct({ id: Schema.String, roomId: Schema.String, ...fields }) as never,
				right: MayBorrow
			} as never) as never,
			right: MayBorrow
		} as never);
	const parts = Parts(
		Schema.Struct({ id: Schema.String, name: Schema.String, spareId: following }),
		{
			title: 'name'
		}
	);
	for (const [name, fields, field] of [
		['Tool', { shelfId: following }, 'shelfId'],
		['Kit', { boxes: parts }, 'spareId']
	] as const)
		expect(opened(name, fields)).toThrow(
			`The field ${field} of ${name}s has follows, and a generated resource offers every record for each value.`
		);
});
