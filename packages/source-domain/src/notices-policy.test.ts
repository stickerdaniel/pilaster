import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as References from 'effect/References';
import * as Schedule from 'effect/Schedule';
import * as Schema from 'effect/Schema';
import type * as Scope from 'effect/Scope';
import { expect, test } from 'vitest';
import { RecordStore } from './index.ts';
import { carry, guardsLive, MayBorrow, Records } from './testing/workshop.ts';

const Mug = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	stock: Schema.Int,
	deliveredAt: Schema.String
});
class MugRecord extends Records.Aggregate('Mug', {
	schema: Mug,
	right: MayBorrow
}) {}
class Mugs extends Records.Resource('Mugs', {
	from: MugRecord,
	right: MayBorrow,
	title: 'name'
}) {}

const resources = Records.all(Mugs);
class LowStock extends Domain.Policy('LowStock', {
	from: MugRecord,
	on: [MugRecord.Created, MugRecord.Updated]
}) {}
class Kitchen extends Domain.Model('Kitchen', {
	...resources,
	policies: [...resources.policies, LowStock]
}) {}
class KitchenApi extends Domain.Api('KitchenApi', { model: Kitchen }) {}

const LowStockLive = LowStock.toLayer(
	Effect.map(Records.Notices, (notices) => ({ event }) => {
		const { id, name, stock, deliveredAt } = event.record;
		return stock > 5
			? Effect.void
			: notices.send({
					id: `low-${id}-${deliveredAt}`,
					to: MayBorrow,
					text: `${name} runs low`,
					opens: { resourceName: 'Mugs', id }
				});
	})
);

test('a policy that sends for every low stock tells once per delivery', () =>
	Effect.gen(function* () {
		const context = yield* Layer.build(
			resources.guards.pipe(
				Layer.provideMerge(Kitchen.layer(Layer.provideMerge(LowStockLive, resources.layer))),
				Layer.provide(Domain.InMemory),
				Layer.provideMerge(Layer.merge(RecordStore.layerMemory, guardsLive))
			)
		).pipe(Effect.provideService(References.MinimumLogLevel, 'Warn'));
		const ada = yield* Effect.provide(KitchenApi.clientInProcess, carry('ada')).pipe(
			Effect.provideContext(context)
		);
		const bell = Effect.map(
			ada.PilasterPulse({ desk: null, notices: true }),
			({ notices }) => notices?.list?.map(({ text }) => text) ?? []
		);
		const counts = (count: number) =>
			bell.pipe(
				Effect.repeat({
					until: (texts) => texts.length === count,
					schedule: Schedule.spaced('20 millis')
				}),
				Effect.timeout('20 seconds')
			);
		const mug = { id: 'mug', name: 'The blue mug', stock: 9, deliveredAt: '2026-05-01' };
		yield* ada.CreateMug(mug);
		let revision = 0;
		const change = (changes: Partial<typeof mug>) =>
			ada.UpdateMug({ id: 'mug', revision: (revision += 1), changes });
		yield* change({ stock: 5 });
		yield* counts(1);
		yield* change({ stock: 4 });
		yield* change({ stock: 40, deliveredAt: '2026-06-01' });
		yield* change({ stock: 5 });
		yield* counts(2);
		yield* change({ stock: 3 });
		yield* Effect.sleep('300 millis');
		expect(yield* bell).toEqual(['The blue mug runs low', 'The blue mug runs low']);
	}).pipe((scenario: Effect.Effect<void, unknown, Scope.Scope>) =>
		Effect.runPromise(Effect.scoped(scenario))
	));
