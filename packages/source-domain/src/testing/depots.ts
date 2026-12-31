import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as References from 'effect/References';
import * as Schema from 'effect/Schema';
import * as Admin from '#repo/core/internal';
import { connect, RecordStore } from '../index.ts';
import { carry, guardsLive, MayBorrow, Records, type PersonId } from './workshop.ts';

const Depot = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	address: Admin.Address(),
	billing: Schema.NullOr(Admin.Address()).pipe(Schema.withDecodingDefaultKey(Effect.succeed(null))),
	labels: Admin.Entries({ most: 4 }),
	stores: Admin.Choices({ grain: 'Grain', steel: 'Steel', wood: 'Wood' }).pipe(
		Schema.withDecodingDefaultKey(Effect.succeed([]))
	),
	tags: Admin.Tags({ most: 4 }).pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
	needs: Schema.NullOr(Admin.Choices({ paint: 'Paint', roof: 'Roof' })).pipe(
		Schema.withDecodingDefaultKey(Effect.succeed(null))
	),
	gates: Admin.Parts(
		Schema.Struct({ id: Schema.String, name: Schema.String, address: Admin.Address() }),
		{ title: 'name' }
	)
}).check(
	Schema.makeFilter(({ labels }) => {
		const index = labels.findIndex(({ value }) => value === 'secret');
		return index < 0
			? undefined
			: { path: ['labels', index, 'value'], issue: 'Keep secrets elsewhere.' };
	})
);

class DepotRecord extends Records.Aggregate('Depot', {
	schema: Depot,
	right: MayBorrow,
	access: {
		address: { hidden: ({ person }) => person.role === 'guest' },
		labels: { hidden: ({ person }) => person.role === 'guest' },
		tags: { hidden: ({ person }) => person.role === 'guest' }
	}
}) {}
class Depots extends Records.Resource('Depots', {
	from: DepotRecord,
	right: MayBorrow,
	title: 'name',
	search: ['name', 'address', 'labels'],
	filters: ['address', 'labels', 'stores', 'tags', 'needs']
}) {}

const resources = Records.all(Depots);
class Harbour extends Domain.Model('Harbour', resources) {}
class HarbourApi extends Domain.Api('HarbourApi', { model: Harbour }) {}
const harbour = connect(HarbourApi);

export const openDepots = Effect.fn(function* (
	store: Layer.Layer<RecordStore> = RecordStore.layerMemory
) {
	const context = yield* Layer.build(
		resources.guards.pipe(
			Layer.provideMerge(Harbour.layer(resources.layer)),
			Layer.provide(Domain.InMemory),
			Layer.provideMerge(Layer.merge(store, guardsLive))
		)
	).pipe(Effect.provideService(References.MinimumLogLevel, 'Warn'));
	const as = (person: PersonId) =>
		Effect.gen(function* () {
			const client = yield* Effect.provide(HarbourApi.clientInProcess, carry(person));
			const sources = yield* Layer.build(
				harbour.layer.pipe(
					Layer.provide(HarbourApi.layerClientInProcess),
					Layer.provide(carry(person))
				)
			);
			return { client, depots: yield* Effect.provide(harbour.source(Depots), sources) };
		}).pipe(Effect.provideContext(context));
	const [ada, bo, gil] = yield* Effect.all([as('ada'), as('bo'), as('gil')]);
	return { ada, bo, gil };
});
export type Session = Effect.Success<ReturnType<typeof openDepots>>['ada'];
