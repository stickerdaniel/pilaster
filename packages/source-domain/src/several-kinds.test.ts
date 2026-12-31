import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Schema from 'effect/Schema';
import { expect, test } from 'vitest';
import * as Admin from '#repo/core/internal';
import { RecordStore } from './index.ts';
import { receiptsOf } from './testing/receipts.ts';
import { carry, guardsLive, MayBorrow, Records, SignedIn } from './testing/workshop.ts';

const Named = Schema.Struct({ id: Schema.String, name: Schema.String });
class OrderRecord extends Records.Aggregate('Order', { schema: Named, right: MayBorrow }) {}
class SupplierRecord extends Records.Aggregate('Supplier', { schema: Named, right: MayBorrow }) {}
class Orders extends Records.Resource('Orders', {
	from: OrderRecord,
	right: SignedIn,
	title: 'name',
	lists: [{ of: () => Tasks, through: 'orderId' }]
}) {}
class Suppliers extends Records.Resource('Suppliers', {
	from: SupplierRecord,
	right: SignedIn,
	title: 'name',
	lists: [{ of: () => Tasks, through: 'supplierId' }]
}) {}

const ABOUT = { order: 'orderId', supplier: 'supplierId' } as const;
const Task = Schema.Struct({
	id: Schema.String,
	text: Schema.String.check(Schema.isNonEmpty()),
	about: Admin.Choice({ order: 'An order', supplier: 'A supplier' }),
	orderId: Schema.NullOr(Schema.String.pipe(Admin.refersTo(() => OrderRecord.schema))),
	supplierId: Schema.NullOr(Schema.String.pipe(Admin.refersTo(() => SupplierRecord.schema)))
}).check(
	Schema.makeFilter((task) =>
		(['order', 'supplier'] as const).flatMap((kind) => {
			const field = ABOUT[kind];
			if (kind === task.about)
				return task[field] === null ? [{ path: [field], issue: `Choose one ${kind}.` }] : [];
			return task[field] === null ? [] : [{ path: [field], issue: 'Leave this empty.' }];
		})
	)
);
class TaskRecord extends Records.Aggregate('Task', { schema: Task, right: SignedIn }) {}
class Tasks extends Records.Resource('Tasks', {
	from: TaskRecord,
	right: SignedIn,
	title: 'text',
	filters: ['about', 'orderId', 'supplierId'],
	sections: {
		Order: {
			fields: ['orderId'],
			when: { about: ['order'] },
			otherwise: 'The task is about a supplier.'
		},
		Supplier: {
			fields: ['supplierId'],
			when: { about: ['supplier'] },
			otherwise: 'The task is about an order.'
		}
	}
}) {}

const resources = Records.all(Orders, Suppliers, Tasks);
class Office extends Domain.Model('Office', resources) {}
class OfficeApi extends Domain.Api('OfficeApi', { model: Office }) {}

const openOffice = Effect.gen(function* () {
	const context = yield* Layer.build(
		resources.guards.pipe(
			Layer.provideMerge(Office.layer(resources.layer)),
			Layer.provide(Domain.InMemory),
			Layer.provideMerge(Layer.merge(RecordStore.layerMemory, guardsLive))
		)
	);
	return yield* Effect.provide(
		OfficeApi.clientInProcess,
		Layer.merge(carry('ada'), Layer.succeedContext(context))
	);
});

test('a task about an order or a supplier is saved, listed and filtered by its kind', () =>
	Effect.runPromise(
		Effect.scoped(
			Effect.gen(function* () {
				const client = yield* openOffice;
				const none = { orderId: null, supplierId: null };
				const [order, supplier] = [{ about: 'order' }, { about: 'supplier' }] as const;
				const atLeast = receiptsOf(
					yield* Effect.all([
						client.CreateOrder({ id: 'o-1', name: 'Order 1' }),
						client.CreateSupplier({ id: 'acme', name: 'ACME' }),
						client.CreateTask({ id: 'pack', text: 'Pack', ...order, ...none, orderId: 'o-1' }),
						client.CreateTask({
							id: 'call',
							text: 'Call',
							...supplier,
							...none,
							supplierId: 'acme'
						})
					])
				);
				for (const [chosen, problem] of [
					[none, { fields: ['supplierId'], text: 'Choose one supplier.' }],
					[
						{ orderId: 'o-1', supplierId: 'acme' },
						{ fields: ['orderId'], text: 'Leave this empty.' }
					]
				] as const)
					expect(
						yield* Effect.flip(
							client.CreateTask({ id: 'bad', text: 'Bad', ...supplier, ...chosen })
						)
					).toMatchObject({ _tag: 'RecordUnfit', problems: [problem] });
				const found = (filters: object) =>
					Effect.map(
						client.TaskPage(
							{
								search: '',
								filters,
								sort: { by: 'id', descending: false },
								take: 5,
								after: null
							},
							{ atLeast }
						),
						({ entries }) => entries.map(({ record, labels }) => [record.id, labels])
					);
				expect(yield* found({})).toEqual([
					['call', { supplierId: 'ACME' }],
					['pack', { orderId: 'Order 1' }]
				]);
				expect(yield* found({ orderId: ['o-1'] })).toEqual([['pack', { orderId: 'Order 1' }]]);
				expect(yield* found({ supplierId: ['acme'] })).toEqual([['call', { supplierId: 'ACME' }]]);
				expect(yield* found({ about: ['order'] })).toEqual([['pack', { orderId: 'Order 1' }]]);
				expect(yield* found({ orderId: [null] })).toEqual([['call', { supplierId: 'ACME' }]]);
			})
		)
	));
