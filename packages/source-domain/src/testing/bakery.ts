import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as References from 'effect/References';
import * as Schema from 'effect/Schema';
import * as Admin from '#repo/core/internal';
import {
	connect,
	RecordArchived,
	RecordMissing,
	RecordStore,
	RecordUnfit,
	snapshotOf
} from '../index.ts';
import {
	carry,
	guardsLive,
	MayBorrow,
	MaySeeShelves,
	Records,
	SignedIn,
	type PersonId
} from './workshop.ts';

const Mill = Schema.Struct({ id: Schema.String, name: Schema.String, secret: Schema.Boolean });
class MillRecord extends Records.Aggregate('Mill', {
	schema: Mill,
	right: MayBorrow,
	deletes: MayBorrow,
	sees: ({ role }) => (role === 'staff' ? {} : { secret: false })
}) {}
class Mills extends Records.Resource('Mills', {
	from: MillRecord,
	right: MayBorrow,
	title: 'name'
}) {}

const toMill = Schema.String.pipe(Admin.refersTo(() => MillRecord.schema));
const Before = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	price: Schema.Int,
	cost: Schema.Int,
	secret: Schema.Boolean,
	sealed: Schema.Boolean,
	millId: Schema.NullOr(toMill),
	millIds: Schema.Array(toMill),
	layers: Admin.Parts(
		Schema.Struct({
			id: Schema.String,
			name: Schema.String,
			millId: toMill,
			spareId: Schema.NullOr(toMill)
		}),
		{ title: 'name' }
	),
	state: Schema.Literals(['draft', 'onSale'])
});
const Cake = Schema.Struct({
	...Before.fields,
	weight: Schema.Int.pipe(Schema.withDecodingDefaultKey(Effect.succeed(1)))
}).check(
	Schema.makeFilter(
		({ price, cost }) => price >= cost || { path: ['price'], issue: 'The price is below the cost.' }
	)
);

const Sign = Schema.Struct({
	id: Schema.String,
	text: Schema.String,
	state: Schema.String,
	millIds: Schema.Array(toMill),
	spareIds: Schema.NullOr(Schema.Array(toMill))
});
class SignWritten extends Domain.Event('SignWritten', snapshotOf(Sign)) {}
class WriteSign extends Domain.Command('WriteSign', {
	middleware: [SignedIn, MayBorrow],
	input: { id: Schema.String, text: Schema.String },
	events: [SignWritten],
	rejects: [RecordMissing, RecordArchived]
}) {}
class SignRecord extends Records.Aggregate('Sign', {
	schema: Sign,
	right: MayBorrow,
	commands: [WriteSign],
	decide: { WriteSign: (_, { text }) => ({ text }) }
}) {}
class Signs extends Records.Resource('Signs', {
	from: SignRecord,
	right: MayBorrow,
	title: 'text',
	update: Admin.Action('WriteSign', {
		command: WriteSign,
		right: MayBorrow,
		on: SignRecord.schema,
		title: 'Write',
		given: { id: 'id' }
	})
}) {}

const bakeryWith = (schema: typeof Cake) => {
	class CakeOnSale extends Domain.Event('CakeOnSale', snapshotOf(schema)) {}
	class PutOnSale extends Domain.Command('PutOnSale', {
		middleware: [SignedIn, MaySeeShelves],
		input: { id: Schema.String },
		events: [CakeOnSale],
		rejects: [RecordMissing, RecordArchived, RecordUnfit]
	}) {}
	class CakeRecord extends Records.Aggregate('Cake', {
		schema,
		right: MaySeeShelves,
		deletes: MaySeeShelves,
		sees: ({ role }) => (role === 'staff' ? {} : { secret: false }),
		access: {
			cost: { hidden: ({ person, values }) => person.role !== 'staff' || values.sealed === true },
			price: { readOnly: ({ values }) => (values.price ?? 0) >= 100 },
			state: { readOnly: ({ values }) => values.id !== undefined }
		},
		commands: [PutOnSale],
		decide: { PutOnSale: () => ({ state: 'onSale' as const }) }
	}) {}
	class Cakes extends Records.Resource('Cakes', {
		from: CakeRecord,
		right: MayBorrow,
		title: 'name'
	}) {}
	const resources = Records.all(Mills, Cakes, Signs);
	class Bakery extends Domain.Model('Bakery', resources) {}
	class BakeryApi extends Domain.Api('BakeryApi', { model: Bakery }) {}
	return {
		BakeryApi,
		Cakes,
		live: resources.guards.pipe(Layer.provideMerge(Bakery.layer(resources.layer)))
	};
};

export const layerBase = Layer.merge(RecordStore.layerMemory, Domain.InMemory);

export const openBakery = Effect.fn(function* (
	base: Layer.Layer<Layer.Success<typeof layerBase>> = layerBase,
	isBefore = false
) {
	const { BakeryApi, Cakes, live } = bakeryWith(
		isBefore ? (Before as unknown as typeof Cake) : Cake
	);
	const context = yield* Layer.build(
		live.pipe(Layer.provide(base), Layer.provideMerge(guardsLive))
	).pipe(Effect.provideService(References.MinimumLogLevel, 'Warn'));
	const { layer, source } = connect(BakeryApi);
	const as = (person: PersonId) =>
		Effect.provide(BakeryApi.clientInProcess, carry(person)).pipe(Effect.provideContext(context));
	const cakesOf = (person: PersonId) =>
		Effect.flatMap(
			Layer.build(
				layer.pipe(Layer.provide(BakeryApi.layerClientInProcess), Layer.provide(carry(person)))
			),
			(connected) => Effect.provide(source(Cakes), connected)
		).pipe(Effect.provideContext(context));
	const [ada, bo, gil, pia] = yield* Effect.all([as('ada'), as('bo'), as('gil'), as('pia')]);
	return { ada, bo, gil, pia, cakesOf };
});
export type Client = Effect.Success<ReturnType<typeof openBakery>>['ada'];
