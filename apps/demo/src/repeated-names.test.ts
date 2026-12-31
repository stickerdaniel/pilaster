import * as Domain from '@alchemy.run/domain';
import * as Cause from 'effect/Cause';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Layer from 'effect/Layer';
import * as Schema from 'effect/Schema';
import { expect, test } from 'vitest';
import { RecordMissing, RecordStore, snapshotOf } from '#repo/source-domain';
import { ActingPerson, MayChangeRooms, MayOpenRooms } from './acting.ts';
import { GuardsLive, PeopleLive, Sessions } from './acting-live.ts';
import { Records } from './records.ts';
import { Tables } from './tables.ts';

const right = MayOpenRooms;
const Bike = Schema.Struct({ id: Schema.String, name: Schema.String });
const Tool = Schema.Struct({ id: Schema.String, label: Schema.String });

class BikeRecord extends Records.Aggregate('Bike', { schema: Bike, right }) {}
class Bikes extends Records.Resource('Bikes', { from: BikeRecord, right, title: 'name' }) {}

class Namesake extends Records.Aggregate('Bike', { schema: Tool, right }) {}
class Namesakes extends Records.Resource('Namesakes', { from: Namesake, right, title: 'label' }) {}

class ToolSent extends Domain.Event('ToolSent', snapshotOf(Tool)) {}
class UpdateBike extends Domain.Command('UpdateBike', {
	middleware: [ActingPerson, MayChangeRooms],
	input: { id: Schema.String },
	events: [ToolSent],
	rejects: [RecordMissing]
}) {}
class ToolRecord extends Records.Aggregate('Tool', {
	schema: Tool,
	right,
	commands: [UpdateBike],
	decide: { UpdateBike: () => ({}) }
}) {}
class Tools extends Records.Resource('Tools', { from: ToolRecord, right, title: 'label' }) {}

const starting = <A, E, R>(shop: Layer.Layer<A, E, R>) =>
	shop.pipe(
		Layer.provide(Domain.InMemory),
		Layer.provide(PeopleLive),
		Layer.provide(GuardsLive),
		Layer.provide(Layer.mergeAll(Tables.layer, Sessions.layer)),
		Layer.provide(RecordStore.layerMemory),
		Layer.build,
		Effect.scoped,
		Effect.exit,
		Effect.map((exit) => (Exit.isFailure(exit) ? Cause.pretty(exit.cause) : 'started'))
	);

test('the server names an aggregate that two resources bring', async () => {
	const resources = Records.all(Bikes, Namesakes);
	class Shop extends Domain.Model('Shop', resources) {}
	const told = await Effect.runPromise(starting(Shop.layer(resources.layer)));
	expect(told).toContain("Duplicate aggregate 'Bike'");
});

test('the server names an own command that another resource has already', async () => {
	const resources = Records.all(Bikes, Tools);
	class Shop extends Domain.Model('Shop', resources) {}
	const told = await Effect.runPromise(starting(Shop.layer(resources.layer)));
	expect(told).toContain(
		'UpdateBike is implemented by the decision UpdateBike and by another decision'
	);
});
