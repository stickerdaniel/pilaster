import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as References from 'effect/References';
import * as Schema from 'effect/Schema';
import * as Admin from '#repo/core';
import { fieldTypes } from '#repo/fields';
import { connect, RecordStore } from '#repo/source-domain';
import { Caller, pagesOf } from '#repo/ui';
import { carry, CurrentPerson, holds, MayListBookings, MayOpenRooms } from '../acting.ts';
import { GuardsLive, PeopleLive, Sessions } from '../acting-live.ts';
import { Records } from '../records.ts';
import { Tables } from '../tables.ts';
import { besideThePage } from './beside-the-page.ts';
import { withRows } from './rows.ts';

export const OFFICE = '1';
export const KEEPER = '10';
const PEOPLE = [
	{ id: OFFICE, name: 'Arlo Ashdown', role: 'office', teamIds: [] },
	{ id: KEEPER, name: 'Bea Birch', role: 'reception', teamIds: [] }
] as const;

type Hiding = Admin.Rule<{ readonly role: string }, { readonly id: string }>;
export const rules: { owner?: Hiding; ownerOfDog?: Hiding; house?: Hiding } = {};
export const fromKeeper: Hiding = { hidden: ({ person }) => person.role === 'reception' };

const Owner = Schema.Struct({ id: Schema.String, name: Schema.String });
class OwnerRecord extends Records.Aggregate('Owner', {
	schema: Owner,
	right: MayOpenRooms,
	access: {
		get name() {
			return rules.owner;
		}
	}
}) {}
class Owners extends Records.Resource('Owners', {
	from: OwnerRecord,
	right: MayOpenRooms,
	title: 'name'
}) {}

const Dog = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	ownerId: Schema.String.pipe(Admin.refersTo(() => OwnerRecord.schema))
});
class DogRecord extends Records.Aggregate('Dog', {
	schema: Dog,
	right: MayOpenRooms,
	access: {
		get ownerId() {
			return rules.ownerOfDog;
		}
	}
}) {}
class Dogs extends Records.Resource('Dogs', {
	from: DogRecord,
	right: MayOpenRooms,
	title: 'name',
	subtitle: 'ownerId',
	list: ['name']
}) {}

const Box = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	house: Admin.Choice({ north: 'North', south: 'South' }),
	size: Schema.Int
});
class BoxRecord extends Records.Aggregate('Box', {
	schema: Box,
	right: MayOpenRooms,
	access: {
		get house() {
			return rules.house;
		}
	}
}) {}
class Boxes extends Records.Resource('Boxes', {
	from: BoxRecord,
	right: MayOpenRooms,
	title: 'name',
	subtitle: 'house',
	note: ({ size }) => `${size} m²`
}) {}

const aTime = { admin: { kind: 'dateTime' } } as const;
const Stay = Schema.Struct({
	id: Schema.String,
	dogId: Schema.String.pipe(Admin.refersTo(() => DogRecord.schema)),
	ownerId: Schema.String.pipe(Admin.refersTo(() => OwnerRecord.schema)),
	boxId: Schema.String.pipe(Admin.refersTo(() => BoxRecord.schema)),
	start: Schema.Int.annotate(aTime),
	end: Schema.Int.annotate(aTime)
});
class StayRecord extends Records.Aggregate('Stay', {
	schema: Stay,
	right: MayListBookings
}) {}
class Stays extends Records.Resource('Stays', {
	from: StayRecord,
	right: MayListBookings,
	title: 'dogId',
	filters: ['dogId', 'boxId'],
	list: ['dogId', 'boxId', 'start', 'end'],
	detail: ['dogId', 'boxId', 'start', 'end'],
	calendar: {
		start: 'start',
		end: 'end',
		beside: 'boxId',
		name: ['dogId', 'ownerId']
	}
}) {}

const Bath = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	stayId: Schema.String.pipe(Admin.refersTo(() => StayRecord.schema))
});
class BathRecord extends Records.Aggregate('Bath', { schema: Bath, right: MayListBookings }) {}
class Baths extends Records.Resource('Baths', {
	from: BathRecord,
	right: MayListBookings,
	title: 'name',
	subtitle: 'stayId',
	search: ['name'],
	list: ['name']
}) {}

const Bill = Schema.Struct({
	id: Schema.String,
	bathId: Schema.String.pipe(Admin.refersTo(() => BathRecord.schema))
});
class BillRecord extends Records.Aggregate('Bill', { schema: Bill, right: MayListBookings }) {}
class Bills extends Records.Resource('Bills', {
	from: BillRecord,
	right: MayListBookings,
	title: 'id',
	filters: ['bathId']
}) {}

const resources = Records.all(Stays, Dogs, Owners, Boxes, Baths, Bills);
class Kennel extends Domain.Model('Kennel', resources) {}
class KennelApi extends Domain.Api('KennelApi', { model: Kennel }) {}
class KennelAdmin extends Admin.Panel('KennelAdmin', {
	serves: KennelApi,
	resources: [Stays, Dogs, Owners, Boxes, Baths, Bills]
}) {}

const kennel = connect(KennelApi);

const server = resources.guards.pipe(
	Layer.provideMerge(Kennel.layer(resources.layer)),
	Layer.provide(Domain.InMemory),
	Layer.provideMerge(Layer.merge(GuardsLive, PeopleLive)),
	Layer.provideMerge(Layer.mergeAll(Tables.layer, Sessions.layer)),
	Layer.provideMerge(RecordStore.layerMemory)
);

const DAY = 86_400_000;

export const openKennel = (monday: number) =>
	Effect.gen(function* () {
		const services = yield* Layer.build(server).pipe(
			Effect.provideService(References.MinimumLogLevel, 'Warn')
		);
		const { persons } = yield* Effect.provide(Tables, services);
		yield* persons.write(
			PEOPLE.map((row, index) => ({ id: row.id, row, stream: 'script', seq: index + 1 }))
		);
		const inProcess = besideThePage(KennelApi, services);
		const client = withRows(
			yield* Effect.provide(
				KennelApi.clientInProcess,
				Layer.merge(Layer.succeedContext(services), carry(Effect.succeed(`${OFFICE}:script`)))
			),
			KennelApi,
			services
		);
		yield* client.CreateOwner({ id: 'emil', name: 'Emil Diehl' });
		yield* client.CreateOwner({ id: 'finn', name: 'Finn Maurer' });
		yield* client.CreateDog({ id: 'd1', name: 'Bella', ownerId: 'emil' });
		yield* client.CreateDog({ id: 'd2', name: 'Bella', ownerId: 'finn' });
		yield* client.CreateBox({ id: 'n1', name: 'Box 1', house: 'north', size: 4 });
		yield* client.CreateBox({ id: 's1', name: 'Box 1', house: 'south', size: 6 });
		for (const [id, dogId, ownerId, boxId, from, to] of [
			['t1', 'd1', 'emil', 'n1', 0, 3],
			['t2', 'd2', 'finn', 's1', 2, 5]
		] as const) {
			const [start, end] = [monday + from * DAY, monday + to * DAY];
			yield* client.CreateStay({ id, dogId, ownerId, boxId, start, end });
		}
		const asCaller = Layer.unwrap(
			Effect.map(Caller, ({ token }) => inProcess.pipe(Layer.provide(carry(token))))
		);
		const views = pagesOf(KennelAdmin, {
			title: 'Kennel',
			fieldTypes,
			sources: kennel
				.sources(Stays, Dogs, Owners, Boxes, Baths, Bills)
				.pipe(Layer.provide(kennel.layer), Layer.provide(asCaller)),
			person: CurrentPerson,
			holds,
			account: ({ name }) => ({ name, detail: 'Kennel' })
		});
		return { client, views };
	});
