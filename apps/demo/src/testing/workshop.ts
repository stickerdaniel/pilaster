import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as References from 'effect/References';
import * as Schema from 'effect/Schema';
import * as Admin from '#repo/core';
import { fieldTypes } from '#repo/fields';
import { connect, RecordStore } from '#repo/source-domain';
import { Caller, pagesOf } from '#repo/ui';
import { carry, holds, MayOpenRooms } from '../acting.ts';
import { GuardsLive, PeopleLive, Sessions } from '../acting-live.ts';
import { personWith } from '../ChoosePerson.ts';
import { Records } from '../records.ts';
import { Tables } from '../tables.ts';
import { besideThePage } from './beside-the-page.ts';
import { withRows } from './rows.ts';
import { PEOPLE } from './stall.ts';

const right = MayOpenRooms;
const Named = { id: Schema.String, name: Schema.String };
const Drive = Admin.Choice({ electric: 'Electric', fuel: 'Fuel' });

class MachineRecord extends Records.Aggregate('Machine', {
	schema: Schema.Struct({ ...Named, drive: Drive, hourly: Schema.Int }),
	right
}) {}
class Machines extends Records.Resource('Machines', {
	from: MachineRecord,
	right,
	title: 'name',
	lists: [{ of: () => Loans, through: 'machine' }]
}) {}
const toMachine = Schema.String.pipe(Admin.refersTo(() => MachineRecord.schema));

class PackRecord extends Records.Aggregate('Pack', {
	schema: Schema.Struct({ ...Named, drive: Drive }),
	right
}) {}
class Packs extends Records.Resource('Packs', { from: PackRecord, right, title: 'name' }) {}

class JobRecord extends Records.Aggregate('Job', {
	schema: Schema.Struct({
		...Named,
		machineId: toMachine,
		drive: Drive,
		hourly: Schema.Int,
		battery: Schema.NullOr(Admin.Choice({ full: 'Full', half: 'Half full' })),
		packId: Schema.NullOr(Schema.String.pipe(Admin.refersTo(() => PackRecord.schema)))
	}),
	right,
	offers: { packId: { follows: ['drive'], where: ({ record }) => ({ drive: record.drive }) } },
	when: { battery: { while: { drive: ['electric'] } } },
	derives: { drive: 'machineId.drive', hourly: 'machineId.hourly' }
}) {}
class Jobs extends Records.Resource('Jobs', { from: JobRecord, right, title: 'name' }) {}

class ShopRecord extends Records.Aggregate('Shop', { schema: Schema.Struct(Named), right }) {}
class Shops extends Records.Resource('Shops', { from: ShopRecord, right, title: 'name' }) {}

class LoanRecord extends Records.Link('Loan', {
	schema: Schema.Struct({
		machine: toMachine,
		shop: Schema.String.pipe(Admin.refersTo(() => ShopRecord.schema)),
		hourly: Schema.Int
	}),
	between: ['machine', 'shop'],
	right,
	derives: { hourly: 'machine.hourly' }
}) {}
class Loans extends Records.Resource('Loans', { from: LoanRecord, right }) {}

const made = [Jobs, Packs, Machines, Shops, Loans] as const;
const resources = Records.all(...made);
class Workshop extends Domain.Model('Workshop', resources) {}
class WorkshopApi extends Domain.Api('WorkshopApi', { model: Workshop }) {}
class WorkshopAdmin extends Admin.Panel('WorkshopAdmin', {
	serves: WorkshopApi,
	resources: made
}) {}
const workshop = connect(WorkshopApi);

const server = resources.guards.pipe(
	Layer.provideMerge(Workshop.layer(resources.layer)),
	Layer.provide(Domain.InMemory),
	Layer.provideMerge(Layer.merge(GuardsLive, PeopleLive)),
	Layer.provideMerge(Layer.mergeAll(Tables.layer, Sessions.layer)),
	Layer.provideMerge(RecordStore.layerMemory)
);

export const openWorkshop = Effect.gen(function* () {
	const services = yield* Layer.build(server).pipe(
		Effect.provideService(References.MinimumLogLevel, 'Warn')
	);
	const { persons } = yield* Effect.provide(Tables, services);
	yield* persons.write([{ id: PEOPLE.office.id, row: PEOPLE.office, stream: 'script', seq: 1 }]);
	const inProcess = besideThePage(WorkshopApi, services);
	const client = withRows(
		yield* Effect.provide(
			WorkshopApi.clientInProcess,
			Layer.merge(
				Layer.succeedContext(services),
				carry(Effect.succeed(`${PEOPLE.office.id}:script`))
			)
		),
		WorkshopApi,
		services
	);
	const asCaller = Layer.unwrap(
		Effect.map(Caller, ({ token }) => inProcess.pipe(Layer.provide(carry(token))))
	);
	const views = pagesOf(WorkshopAdmin, {
		title: 'Workshop',
		fieldTypes,
		sources: workshop.sources(...made).pipe(Layer.provide(workshop.layer), Layer.provide(asCaller)),
		person: personWith,
		holds,
		account: ({ name }) => ({ name, detail: 'Workshop' })
	});
	const machines = [
		{ id: 'saw', name: 'Table saw', drive: 'electric', hourly: 12 },
		{ id: 'drill', name: 'Drill', drive: 'electric', hourly: 8 },
		{ id: 'mower', name: 'Mower', drive: 'fuel', hourly: 20 }
	] as const;
	yield* Effect.forEach(machines, (machine) => client.CreateMachine(machine));
	yield* client.CreatePack({ id: 'cell', name: 'Cell', drive: 'electric' });
	yield* client.CreatePack({ id: 'can', name: 'Can', drive: 'fuel' });
	yield* client.CreateShop({ id: 'north', name: 'North shop' });
	yield* client.AddLoan({ machine: ['saw'], shop: ['north'] });
	yield* client.CreateJob({
		id: 'belt',
		name: 'New belt',
		machineId: 'mower',
		battery: null,
		packId: null
	});
	yield* client.JobDetails({ id: 'belt' });
	const changeJob = Effect.fn(function* (changes: {
		readonly machineId?: string;
		readonly name?: string;
	}) {
		const found = yield* client.JobDetails({ id: 'belt' });
		const revision = found?.record.revision ?? 0;
		yield* client.UpdateJob({ id: 'belt', revision, changes });
		yield* client.JobDetails({ id: 'belt' });
	});
	const archiveMachine = (id: string) => client.ArchiveMachine({ id });
	return { views, changeJob, archiveMachine };
});
