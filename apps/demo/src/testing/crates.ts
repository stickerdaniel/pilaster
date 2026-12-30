import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as References from 'effect/References';
import * as Schema from 'effect/Schema';
import * as Admin from '#repo/core';
import { fieldTypes } from '#repo/fields';
import {
	connect,
	RecordArchived,
	RecordMissing,
	RecordNotArchived,
	RecordStore,
	snapshotOf
} from '#repo/source-domain';
import { Caller, pagesOf } from '#repo/ui';
import { ActingPerson, carry, holds, MayChangeRooms, MayOpenRooms } from '../acting.ts';
import { GuardsLive, Sessions } from '../acting-live.ts';
import { personWith } from '../ChoosePerson.ts';
import { Records } from '../records.ts';
import { Tables } from '../tables.ts';
import { visit } from './app.ts';
import { withRows } from './rows.ts';

export const OFFICE = '1';
export const GUEST = '10';

const Crate = Schema.Struct({ id: Schema.String, name: Schema.String });

class CrateReturned extends Domain.Event('CrateReturned', snapshotOf(Crate)) {}
class ReturnCrate extends Domain.Command('ReturnCrate', {
	middleware: [ActingPerson, MayChangeRooms],
	input: { id: Schema.String },
	events: [CrateReturned],
	rejects: [RecordMissing, RecordNotArchived]
}) {}

class CrateRecord extends Records.Aggregate('Crate', {
	schema: Crate,
	right: MayOpenRooms,
	deletes: MayChangeRooms,
	restores: false,
	commands: [ReturnCrate],
	decide: { ReturnCrate: () => ({ archived: false }) }
}) {}

const Return = Admin.Action('Return', {
	command: ReturnCrate,
	right: MayChangeRooms,
	on: CrateRecord.schema,
	title: 'Bring back',
	done: 'brought back',
	restores: true,
	ask: true,
	given: { id: 'id' }
});

class Crates extends Records.Resource('Crates', {
	from: CrateRecord,
	right: MayOpenRooms,
	title: 'name',
	actions: [Return]
}) {}

const Pallet = Schema.Struct({ id: Schema.String, name: Schema.String });

class PalletStored extends Domain.Event('PalletStored', snapshotOf(Pallet)) {}
class StorePallet extends Domain.Command('StorePallet', {
	middleware: [ActingPerson, MayChangeRooms],
	input: { id: Schema.String },
	events: [PalletStored],
	rejects: [RecordMissing, RecordArchived]
}) {}

class PalletRecord extends Records.Aggregate('Pallet', {
	schema: Pallet,
	right: MayOpenRooms,
	archives: false,
	commands: [StorePallet],
	decide: { StorePallet: () => ({ archived: true }) }
}) {}

const Store = Admin.Action('Store', {
	command: StorePallet,
	right: MayChangeRooms,
	on: PalletRecord.schema,
	title: 'Put away',
	archives: true,
	given: { id: 'id' }
});

class Pallets extends Records.Resource('Pallets', {
	from: PalletRecord,
	right: MayOpenRooms,
	title: 'name',
	actions: [Store]
}) {}

class RampRecord extends Records.Aggregate('Ramp', {
	schema: Schema.Struct({ id: Schema.String, name: Schema.String }),
	right: MayOpenRooms,
	archives: false
}) {}

class Ramps extends Records.Resource('Ramps', {
	from: RampRecord,
	right: MayOpenRooms,
	title: 'name'
}) {}

class DriverRecord extends Records.Aggregate('Driver', {
	schema: Schema.Struct({ id: Schema.String, name: Schema.String }),
	right: MayOpenRooms
}) {}

class Drivers extends Records.Resource('Drivers', {
	from: DriverRecord,
	right: MayOpenRooms,
	title: 'name'
}) {}

const Load = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	seal: Schema.String.pipe(Schema.withDecodingDefaultKey(Effect.sync(() => crypto.randomUUID()))),
	crateId: Schema.String.pipe(Admin.refersTo(() => CrateRecord.schema))
});

const Truck = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	driverId: Schema.NullOr(Schema.String.pipe(Admin.refersTo(() => DriverRecord.schema))),
	crateId: Schema.NullOr(Schema.String.pipe(Admin.refersTo(() => CrateRecord.schema))),
	spareIds: Schema.Array(Schema.String.pipe(Admin.refersTo(() => CrateRecord.schema))),
	loads: Admin.Parts(Load, { title: 'name' })
});

class TruckRecord extends Records.Aggregate('Truck', {
	schema: Truck,
	right: MayOpenRooms,
	deletes: MayChangeRooms,
	access: { spareIds: { hidden: ({ person }) => person.role !== 'office' } }
}) {}

class Trucks extends Records.Resource('Trucks', {
	from: TruckRecord,
	right: MayOpenRooms,
	title: 'name'
}) {}

class PassRecord extends Records.Aggregate('Pass', {
	schema: Schema.Struct({ id: Schema.String, name: Schema.String }),
	right: MayChangeRooms
}) {}

class Passes extends Records.Resource('Passes', {
	from: PassRecord,
	right: MayChangeRooms,
	noun: { one: 'pass', other: 'passes' },
	title: 'name'
}) {}

const Stop = Schema.Struct({
	id: Schema.String,
	crateId: Schema.String.pipe(Admin.refersTo(() => CrateRecord.schema)),
	pieces: Schema.Int
});
const Check = Schema.Struct({
	id: Schema.String,
	passId: Schema.String.pipe(Admin.refersTo(() => PassRecord.schema))
});

class TourRecord extends Records.Aggregate('Tour', {
	schema: Schema.Struct({
		id: Schema.String,
		name: Schema.String,
		stops: Admin.Parts(Stop, { title: 'crateId' }),
		checks: Admin.Parts(Check, { title: 'passId' })
	}),
	right: MayOpenRooms
}) {}

class Tours extends Records.Resource('Tours', {
	from: TourRecord,
	right: MayOpenRooms,
	title: 'name'
}) {}

const resources = Records.all(Crates, Drivers, Trucks, Pallets, Ramps, Passes, Tours);
class Yard extends Domain.Model('Yard', resources) {}
class YardApi extends Domain.Api('YardApi', { model: Yard }) {}
class YardAdmin extends Admin.Panel('YardAdmin', {
	serves: YardApi,
	resources: [Crates, Drivers, Trucks, Pallets, Ramps, Passes, Tours]
}) {}

class CratesAdmin extends Admin.Panel('CratesAdmin', {
	serves: YardApi,
	resources: [Crates, Drivers, Pallets, Ramps],
	leftOut: [
		TruckRecord.Create,
		TruckRecord.Update,
		TruckRecord.Archive,
		TruckRecord.Restore,
		TruckRecord.Delete,
		PassRecord.Create,
		PassRecord.Update,
		PassRecord.Archive,
		PassRecord.Restore,
		TourRecord.Create,
		TourRecord.Update,
		TourRecord.Archive,
		TourRecord.Restore
	]
}) {}

const yard = connect(YardApi);

const server = resources.guards.pipe(
	Layer.provideMerge(Yard.layer(resources.layer)),
	Layer.provide(Domain.InMemory),
	Layer.provideMerge(GuardsLive),
	Layer.provideMerge(Layer.mergeAll(Tables.layer, Sessions.layer)),
	Layer.provideMerge(RecordStore.layerMemory)
);

export const openYard = Effect.gen(function* () {
	const services = yield* Layer.build(server).pipe(
		Effect.provideService(References.MinimumLogLevel, 'Warn')
	);
	const { persons } = yield* Effect.provide(Tables, services);
	const office = { id: OFFICE, name: 'Arlo Ashdown', role: 'office', teamIds: [] } as const;
	const guest = { id: GUEST, name: 'Bea Birch', role: 'reception', teamIds: [] } as const;
	yield* persons.write(
		[office, guest].map((row) => ({ id: row.id, row, stream: 'script', seq: 1 }))
	);
	const inProcess = YardApi.layerClientInProcess.pipe(
		Layer.provide(Layer.succeedContext(services))
	);
	const clientOf = (person: string) =>
		Effect.map(
			Effect.provide(
				YardApi.clientInProcess,
				Layer.merge(Layer.succeedContext(services), carry(Effect.succeed(`${person}:script`)))
			),
			(client) => withRows(client, YardApi, services)
		);
	const client = yield* clientOf(OFFICE);
	const asCaller = Layer.unwrap(
		Effect.map(Caller, ({ token }) => inProcess.pipe(Layer.provide(carry(token))))
	);
	const shared = {
		title: 'Yard',
		fieldTypes,
		sources: yard
			.sources(Crates, Drivers, Trucks, Pallets, Ramps, Passes, Tours)
			.pipe(Layer.provide(yard.layer), Layer.provide(asCaller)),
		person: personWith,
		holds,
		account: ({ name }: { readonly name: string }) => ({ name, detail: 'Yard' })
	};
	const opening = (views: NonNullable<NonNullable<Parameters<typeof visit>[1]>['views']>) =>
		Effect.fn(function* (url: string, person = OFFICE) {
			const session = yield* visit('', { url, person, views });
			yield* session.answered;
			return session;
		});
	const open = opening(pagesOf(YardAdmin, shared));
	const archivedBefore = Effect.fn(function* (id: string, name: string) {
		const ramps = yield* Effect.provideContext(Ramps.from, services);
		const by = { id: OFFICE, name: office.name };
		const record = { id, name, revision: 1 };
		const { stream, version } = yield* ramps.import(
			id,
			[
				new Ramps.from.Created({ record: { ...record, archived: false }, by }),
				new Ramps.from.Archived({ record: { ...record, revision: 2, archived: true }, by })
			],
			{ commandId: id }
		);
		yield* client.RampCount({ search: '', filters: {} }, { atLeast: [{ stream, version }] });
	});
	return {
		client,
		clientOf,
		archivedBefore,
		open,
		openCrates: opening(pagesOf(CratesAdmin, shared))
	};
});
