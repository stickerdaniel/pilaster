import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Layer from 'effect/Layer';
import * as References from 'effect/References';
import * as Schema from 'effect/Schema';
import * as Scope from 'effect/Scope';
import { afterAll, beforeAll, expect, test } from 'vitest';
import * as Admin from '#repo/core/internal';
import { startPostgres } from './testing/postgres.ts';
import { receiptsOf } from './testing/receipts.ts';
import { carry, guardsLive, MayBorrow, Records } from './testing/workshop.ts';

const Named = Schema.Struct({ id: Schema.String, name: Schema.String });
const right = MayBorrow;

class HarbourRecord extends Records.Aggregate('Harbour', { schema: Named, right }) {}
class BoatRecord extends Records.Aggregate('Boat', { schema: Named, right }) {}
class PilotRecord extends Records.Aggregate('Pilot', { schema: Named, right }) {}
const toHarbour = Schema.String.pipe(Admin.refersTo(() => HarbourRecord.schema));
const toBoat = Schema.String.pipe(Admin.refersTo(() => BoatRecord.schema));
const toPilot = Schema.String.pipe(Admin.refersTo(() => PilotRecord.schema));

const Berth = Schema.Struct({
	harbour: toHarbour,
	boat: toBoat,
	pilot: Schema.NullOr(toPilot),
	helpers: Schema.Array(toPilot),
	tags: Schema.Array(Schema.String).annotate({ admin: { kind: 'tags' } }),
	size: Schema.Literals(['small', 'large']),
	isPaid: Schema.Boolean,
	address: Schema.NullOr(Admin.Address()),
	labels: Admin.Entries({ most: 4 }),
	fees: Admin.Parts(Schema.Struct({ id: Schema.String, name: Schema.String, price: Schema.Int }), {
		title: 'name'
	})
});
class BerthRecord extends Records.Link('Berth', {
	schema: Berth,
	between: ['harbour', 'boat'],
	right
}) {}

const HARBOURS = 'Harbours';
class Harbours extends Records.Resource(HARBOURS, { from: HarbourRecord, right, title: 'name' }) {}
class Boats extends Records.Resource('Boats', { from: BoatRecord, right, title: 'name' }) {}
class Pilots extends Records.Resource('Pilots', { from: PilotRecord, right, title: 'name' }) {}
class Berths extends Records.Resource('Berths', { from: BerthRecord, right }) {}

const resources = Records.all(Harbours, Boats, Pilots, Berths);
class Coast extends Domain.Model('Coast', resources) {}
class CoastApi extends Domain.Api('CoastApi', { model: Coast }) {}

const scope = Scope.makeUnsafe();
let postgres: Effect.Success<typeof startPostgres>;
beforeAll(async () => {
	postgres = await Effect.runPromise(Effect.provideService(startPostgres, Scope.Scope, scope));
}, 120_000);
afterAll(() => Effect.runPromise(Scope.close(scope, Exit.void)));

const ADDRESS = { street: 'Pier 1', line2: '', postalCode: '1000', city: 'Aarhus', country: 'DK' };

test('each kind of field stands in the past of a link: what it held, and what changed', () =>
	Effect.runPromise(
		Effect.scoped(
			Effect.gen(function* () {
				const { store } = yield* postgres.emptyDatabase;
				const context = yield* Layer.build(
					resources.guards.pipe(
						Layer.provideMerge(Coast.layer(resources.layer)),
						Layer.provide(Domain.InMemory),
						Layer.provideMerge(Layer.merge(store, guardsLive))
					)
				).pipe(Effect.provideService(References.MinimumLogLevel, 'Warn'));
				const client = yield* Effect.provide(CoastApi.clientInProcess, carry('ada')).pipe(
					Effect.provideContext(context)
				);
				const made = receiptsOf(
					yield* Effect.all([
						client.CreateHarbour({ id: 'h', name: 'Aarhus' }),
						client.CreateBoat({ id: 'b', name: 'Ada' }),
						client.CreatePilot({ id: 'p', name: 'Finn' }),
						client.CreatePilot({ id: 'q', name: 'Mats' })
					])
				);
				yield* client.AddBerth({
					harbour: ['h'],
					boat: ['b'],
					pilot: 'p',
					helpers: ['q'],
					tags: ['dry'],
					size: 'small',
					isPaid: false,
					address: ADDRESS,
					labels: [{ key: 'row', value: '7' }],
					fees: [{ id: 'one', name: 'Night', price: 4 }]
				});
				const { commits } = yield* client.UpdateBerth({
					id: 'h:b',
					revision: 1,
					changes: {
						pilot: null,
						helpers: { added: ['p'], removed: [] },
						size: 'large',
						fees: {
							added: [],
							changed: { one: { price: 5 } },
							removed: [],
							order: ['one'],
							moved: false
						}
					} as never
				});
				const { entries } = yield* client.PilasterLinkPast(
					{ resource: HARBOURS, id: 'h', after: null },
					{ atLeast: [...made, ...commits] }
				);
				const [changed, added] = entries;
				expect(added).toMatchObject({ what: 'added', other: 'Ada', link: 'h:b', changes: [] });
				expect(added?.values.map(({ field, value }) => [field, value])).toEqual([
					['pilot', 'Finn'],
					['helpers', ['Mats']],
					['tags', ['dry']],
					['size', 'small'],
					['isPaid', false],
					['address.street', 'Pier 1'],
					['address.postalCode', '1000'],
					['address.city', 'Aarhus'],
					['address.country', 'DK'],
					['labels.row', '7'],
					['fees.one', 'Night']
				]);
				expect(changed?.values).toEqual([]);
				expect(changed?.changes.map(({ field, before, after }) => [field, before, after])).toEqual([
					['pilot', 'Finn', null],
					['helpers', ['Mats'], ['Finn', 'Mats']],
					['size', 'small', 'large'],
					['fees.one.price', 4, 5]
				]);
			})
		)
	));
