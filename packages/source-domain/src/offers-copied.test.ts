import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as References from 'effect/References';
import * as Schema from 'effect/Schema';
import type * as Scope from 'effect/Scope';
import { expect, test } from 'vitest';
import * as Admin from '#repo/core/internal';
import { RecordStore } from './index.ts';
import { carry, guardsLive, MayBorrow, Records } from './testing/workshop.ts';

const right = MayBorrow;
const Drive = Admin.Choice({ electric: 'Electric', fuel: 'Fuel' });

const Van = Schema.Struct({ id: Schema.String, drive: Schema.NullOr(Drive) });
class VanRecord extends Records.Aggregate('Van', {
	schema: Van,
	right
}) {}
const Charger = Schema.Struct({ id: Schema.String });
class ChargerRecord extends Records.Aggregate('Charger', {
	schema: Charger,
	right
}) {}
const vanId = Schema.String.pipe(Admin.refersTo(() => VanRecord.schema));
const chargerId = Schema.String.pipe(Admin.refersTo(() => ChargerRecord.schema));

const Trip = Schema.Struct({
	id: Schema.String,
	vanId,
	drive: Schema.NullOr(Drive),
	chargerId: Schema.NullOr(chargerId),
	cableId: Schema.NullOr(chargerId)
});
class TripRecord extends Records.Aggregate('Trip', {
	schema: Trip,
	right,
	derives: { drive: 'vanId.drive' },
	when: { cableId: { while: { drive: ['electric'] } } },
	offers: {
		vanId: { has: { taken: { through: 'vanId' } }, where: () => ({ taken: false }) },
		chargerId: {
			follows: ['drive'],
			has: {
				taken: { through: 'chargerId', where: ({ record }) => ({ drive: record.drive }) }
			},
			where: () => ({ taken: false })
		},
		cableId: { has: { taken: { through: 'cableId' } }, where: () => ({ taken: false }) }
	}
}) {}

const Spot = Schema.Struct({ van: vanId, charger: chargerId, drive: Schema.NullOr(Drive) });
class SpotRecord extends Records.Link('Spot', {
	schema: Spot,
	between: ['van', 'charger'],
	right,
	derives: { drive: 'van.drive' },
	offers: {
		charger: {
			has: { busy: { through: 'charger', where: () => ({ drive: 'electric' as const }) } },
			where: () => ({ busy: false })
		}
	}
}) {}

class Vans extends Records.Resource('Vans', { from: VanRecord, right, title: 'id' }) {}
class Chargers extends Records.Resource('Chargers', { from: ChargerRecord, right, title: 'id' }) {}
class Trips extends Records.Resource('Trips', { from: TripRecord, right, title: 'id' }) {}
class Spots extends Records.Resource('Spots', { from: SpotRecord, right }) {}
const resources = Records.all(Vans, Chargers, Trips, Spots);
class Depot extends Domain.Model('Depot', resources) {}
class DepotApi extends Domain.Api('DepotApi', { model: Depot }) {}

const openDepot = Effect.gen(function* () {
	const context = yield* Layer.build(
		resources.guards.pipe(
			Layer.provideMerge(Depot.layer(resources.layer)),
			Layer.provide(Domain.InMemory),
			Layer.provideMerge(Layer.merge(RecordStore.layerMemory, guardsLive))
		)
	).pipe(Effect.provideService(References.MinimumLogLevel, 'Warn'));
	const ada = yield* DepotApi.clientInProcess.pipe(
		Effect.provide(carry('ada')),
		Effect.provide(context)
	);
	for (const [id, drive] of [
		['volt', 'electric'],
		['watt', 'electric'],
		['tank', 'fuel'],
		['pump', 'fuel'],
		['bare', null]
	] as const)
		yield* ada.CreateVan({ id, drive });
	for (const id of ['left', 'right']) yield* ada.CreateCharger({ id });
	return ada;
});
type Client = Effect.Success<typeof openDepot>;

const run = <A, E>(scenario: (ada: Client) => Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(Effect.flatMap(openDepot, scenario)));

type Commits = Effect.Success<ReturnType<Client['CreateTrip']>>['commits'];
const seen = (client: Client, { commits }: { readonly commits: Commits }) =>
	client.TripPage(
		{
			search: '',
			filters: {},
			sort: { by: 'id', descending: false },
			take: 25,
			after: null
		},
		{ atLeast: commits }
	);
const trip = (id: string, van: string, others: object = {}) => ({
	id,
	vanId: van,
	chargerId: null,
	cableId: null,
	...others
});
const saved = (client: Client, sent: ReturnType<typeof trip>) =>
	Effect.flatMap(client.CreateTrip(sent), (made) => seen(client, made));
const unfit = (field: string, id: string, follows: readonly string[] = []) => ({
	_tag: 'ReferenceRefused',
	chosen: [{ field, id, unfit: { follows, sent: true } }]
});

test('a van that no trip has yet brings its drive along, and a taken one is refused', () =>
	run((ada) =>
		Effect.gen(function* () {
			yield* saved(ada, trip('one', 'volt'));
			expect(yield* Effect.flip(ada.CreateTrip(trip('two', 'volt')))).toMatchObject(
				unfit('vanId', 'volt')
			);
			yield* saved(ada, trip('two', 'watt'));
			const moved = yield* ada.UpdateTrip({ id: 'two', revision: 1, changes: { vanId: 'tank' } });
			const { entries } = yield* seen(ada, moved);
			expect(entries.map(({ record }) => [record.vanId, record.drive])).toEqual([
				['volt', 'electric'],
				['tank', 'fuel']
			]);
		})
	));

test('a charger that follows the copied drive is free or taken by the drive of the chosen van', () =>
	run((ada) =>
		Effect.gen(function* () {
			const taken = unfit('chargerId', 'left', ['drive']);
			yield* saved(ada, trip('one', 'volt', { chargerId: 'left' }));
			expect(
				yield* Effect.flip(ada.CreateTrip(trip('two', 'watt', { chargerId: 'left' })))
			).toMatchObject(taken);
			yield* saved(ada, trip('two', 'tank', { chargerId: 'left' }));
			const change = (changes: object) =>
				ada.UpdateTrip({ id: 'two', revision: 1, changes: { chargerId: 'left', ...changes } });
			expect(yield* Effect.flip(change({ vanId: 'watt' }))).toMatchObject(taken);
			const { entries } = yield* seen(ada, yield* change({ vanId: 'pump' }));
			expect(entries.map(({ record }) => [record.chargerId, record.drive])).toEqual([
				['left', 'electric'],
				['left', 'fuel']
			]);
		})
	));

test('a charger is saved with a van that got its drive after the trip', () =>
	run((ada) =>
		Effect.gen(function* () {
			yield* saved(ada, trip('one', 'bare'));
			yield* ada.UpdateVan({ id: 'bare', revision: 1, changes: { drive: 'electric' } });
			const changes = { vanId: 'bare', chargerId: 'left' };
			const { entries } = yield* seen(
				ada,
				yield* ada.UpdateTrip({ id: 'one', revision: 1, changes })
			);
			expect(entries.map(({ record }) => [record.chargerId, record.drive])).toEqual([
				['left', 'electric']
			]);
		})
	));

test('a field in use by the copied drive is saved with a free record, and refused with a taken one', () =>
	run((ada) =>
		Effect.gen(function* () {
			const { entries } = yield* saved(ada, trip('one', 'volt', { cableId: 'left' }));
			expect(entries.map(({ record }) => record.cableId)).toEqual(['left']);
			expect(
				yield* Effect.flip(ada.CreateTrip(trip('two', 'watt', { cableId: 'left' })))
			).toMatchObject(unfit('cableId', 'left'));
		})
	));

test('the pairs of one Add count for each other by the drive that each one copies', () =>
	run((ada) =>
		Effect.gen(function* () {
			const both = (van: readonly string[]) => ada.AddSpot({ van, charger: ['left'] });
			expect(yield* Effect.flip(both(['volt', 'watt']))).toMatchObject(unfit('charger', 'left'));
			yield* both(['tank', 'pump']);
		})
	));
