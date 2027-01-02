import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as References from 'effect/References';
import * as Schedule from 'effect/Schedule';
import * as Schema from 'effect/Schema';
import type * as Scope from 'effect/Scope';
import { expect, test } from 'vitest';
import { RecordStore } from './index.ts';
import { PilasterTaken, placeOf } from './taken.ts';
import { carry, guardsLive, MaySeeShelves, Records, type PersonId } from './testing/workshop.ts';

const openOrders = Effect.fn(function* (unique: 'code' | 'rank' | 'changes') {
	let codes = 0;
	const code = Effect.sync(() => `code-${(codes += 1)}`);
	const Order = Schema.Struct({
		id: Schema.String,
		title: Schema.String,
		code: Schema.String.pipe(Schema.withDecodingDefaultKey(code)),
		rank: Schema.Int.pipe(Schema.withDecodingDefaultKey(Effect.succeed(5))),
		changes: Schema.NullOr(Schema.String).pipe(Schema.withDecodingDefaultKey(Effect.succeed(null)))
	});
	class OrderRecord extends Records.Aggregate('Order', {
		schema: Order,
		right: MaySeeShelves,
		access: { code: { readOnly: ({ person }) => person.role === 'guest' } },
		unique: [unique]
	}) {}
	class Orders extends Records.Resource('Orders', {
		from: OrderRecord,
		right: MaySeeShelves,
		title: 'title',
		imports: MaySeeShelves
	}) {}
	const resources = Records.all(Orders);
	class Shop extends Domain.Model('Shop', resources) {}
	class ShopApi extends Domain.Api('ShopApi', { model: Shop }) {}
	const context = yield* Layer.build(
		resources.guards.pipe(
			Layer.provideMerge(Shop.layer(resources.layer)),
			Layer.provideMerge(guardsLive),
			Layer.provide(Domain.InMemory),
			Layer.provideMerge(RecordStore.layerMemory)
		)
	).pipe(Effect.provideService(References.MinimumLogLevel, 'Warn'));
	const as = (person: PersonId) =>
		ShopApi.clientInProcess.pipe(Effect.provide(carry(person)), Effect.provideContext(context));
	const [ada, gil] = yield* Effect.all([as('ada'), as('gil')]);
	const here = <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.provide(effect, context);
	const saved = (id: string) =>
		here(
			Effect.flatMap(OrderRecord, (orders) =>
				Effect.map(
					orders.get(id),
					(held) => (held as { readonly record: typeof Order.Type } | null)?.record
				)
			)
		);
	const claimedBy = (value: string) =>
		here(
			Effect.flatMap(PilasterTaken, (taken) =>
				Effect.map(
					taken.get(placeOf('Order', { fields: [unique], exact: [] }, value)),
					({ by }) => by
				)
			)
		);
	return { ada, gil, here, saved, claimedBy, OrderRecord };
});

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));
const taken = (field: string, id: string) =>
	expect.objectContaining({ _tag: 'RecordTaken', field, id });

test.each(['ada', 'gil'] as const)(
	'a value that the default makes for each record is the one that %s holds',
	(person) =>
		run(
			Effect.gen(function* () {
				const shop = yield* openOrders('code');
				yield* shop[person].CreateOrder({ id: 'a', title: 'A' });
				yield* shop[person].CreateOrder({ id: 'b', title: 'B' });
				const [a, b] = [yield* shop.saved('a'), yield* shop.saved('b')];
				expect(a?.code).not.toBe(b?.code);
				expect(yield* shop.claimedBy(a?.code ?? '')).toEqual(['a']);
				expect(yield* shop.claimedBy(b?.code ?? '')).toEqual(['b']);
				expect(
					yield* Effect.flip(
						shop.ada.CreateOrder({ id: 'c', title: 'C', code: a?.code.toUpperCase() ?? '' })
					)
				).toEqual(taken('code', 'a'));
			})
		)
);

test('a create that arrives twice answers as the first time', () =>
	run(
		Effect.gen(function* () {
			const { ada, saved } = yield* openOrders('code');
			const first = yield* ada.CreateOrder({ id: 'a', title: 'A' }, { commandId: 'once' });
			const before = yield* saved('a');
			const again = yield* ada.CreateOrder({ id: 'a', title: 'A' }, { commandId: 'once' });
			expect(again).toEqual(first);
			expect(yield* saved('a')).toEqual(before);
		})
	));

test('a default that is the same for each record belongs to the first one', () =>
	run(
		Effect.gen(function* () {
			const { ada, saved } = yield* openOrders('rank');
			yield* ada.CreateOrder({ id: 'a', title: 'A' });
			expect(yield* saved('a')).toMatchObject({ rank: 5 });
			expect(yield* Effect.flip(ada.CreateOrder({ id: 'b', title: 'B' }))).toEqual(
				taken('rank', 'a')
			);
			expect(yield* Effect.flip(ada.CreateOrder({ id: 'b', title: 'B', rank: 5 }))).toEqual(
				taken('rank', 'a')
			);
			yield* ada.CreateOrder({ id: 'b', title: 'B', rank: 6 });
		})
	));

test('an import without the column gives each record a value of its own', () =>
	run(
		Effect.gen(function* () {
			const { ada, saved, claimedBy } = yield* openOrders('code');
			const values = [{ title: 'One' }, { title: 'Two' }];
			const checked = yield* ada.PilasterImportCheck({
				of: 'Orders',
				rows: values.map((each, at) => ({
					line: at + 2,
					id: null,
					own: `row-${at}`,
					values: each,
					names: {},
					unread: []
				}))
			});
			expect(checked.map(({ reason }) => reason)).toEqual([null, null]);
			yield* ada.OrderImport({
				id: 'import-1',
				file: 'orders.csv',
				columns: ['Title'],
				rows: 2,
				parts: 1,
				existing: 'change'
			});
			yield* ada.PilasterImportRows({
				id: 'import-1',
				part: 0,
				rows: checked.map(({ line, id, revision, met }, at) => ({
					line,
					id,
					revision,
					met,
					values: values[at] ?? {},
					cells: [],
					reason: null
				}))
			});
			const end = yield* ada.PilasterRunAnswer({ id: 'import-1' }).pipe(
				Effect.repeat({
					until: ({ stands }) => stands._tag === 'Ended',
					schedule: Schedule.spaced('20 millis')
				}),
				Effect.timeout('30 seconds')
			);
			expect(end).toMatchObject({ done: 2, leftOut: [] });
			for (const { id } of checked)
				expect(yield* claimedBy((yield* saved(id))?.code ?? '')).toEqual([id]);
		})
	));

test.each([
	['one made for each record', 'code', {}, {}],
	['one that the row names', 'code', { code: 'mine' }, { code: 'mine' }],
	['one that is the same for each record', 'rank', {}, { rank: 5 }]
] as const)('the check tells of %s what the import will store', (_, unique, named, told) =>
	run(
		Effect.gen(function* () {
			const { ada } = yield* openOrders(unique);
			const row = { line: 2, id: null, own: 'row', names: {}, unread: [] };
			const values = { title: 'One', ...named };
			const [checked] = yield* ada.PilasterImportCheck({
				of: 'Orders',
				rows: [{ ...row, values }]
			});
			expect(checked?.unique).toEqual(told);
		})
	)
);

test('a script without the value holds the one that it writes', () =>
	run(
		Effect.gen(function* () {
			const { here, saved, claimedBy, OrderRecord } = yield* openOrders('code');
			const { brought } = yield* here(
				OrderRecord.bring([{ id: 'old', title: 'Old', createdAt: 1 }], { commandId: 'move' })
			);
			expect(brought).toBe(1);
			expect(yield* claimedBy((yield* saved('old'))?.code ?? '')).toEqual(['old']);
		})
	));

test('a field with the name changes is a field', () =>
	run(
		Effect.gen(function* () {
			const { ada, claimedBy } = yield* openOrders('changes');
			yield* ada.CreateOrder({ id: 'a', title: 'A', changes: 'one' });
			yield* ada.CreateOrder({ id: 'b', title: 'B', changes: null });
			expect(yield* claimedBy('one')).toEqual(['a']);
			const again = { changes: 'One' };
			expect(yield* Effect.flip(ada.UpdateOrder({ id: 'b', revision: 1, changes: again }))).toEqual(
				taken('changes', 'a')
			);
			yield* ada.UpdateOrder({ id: 'b', revision: 1, changes: { changes: 'two' } });
			expect(yield* claimedBy('two')).toEqual(['b']);
		})
	));

test('a unique field stands beside one with the name changes', () =>
	run(
		Effect.gen(function* () {
			const { ada, claimedBy } = yield* openOrders('code');
			yield* ada.CreateOrder({ id: 'a', title: 'A', code: 'one', changes: 'a word' });
			expect(yield* claimedBy('one')).toEqual(['a']);
			yield* ada.UpdateOrder({
				id: 'a',
				revision: 1,
				changes: { code: 'two', changes: 'another word' }
			});
			expect(yield* claimedBy('two')).toEqual(['a']);
		})
	));
