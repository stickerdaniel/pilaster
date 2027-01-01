import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Latch from 'effect/Latch';
import * as Layer from 'effect/Layer';
import * as References from 'effect/References';
import * as Schema from 'effect/Schema';
import * as Admin from '#repo/core';
import { fieldTypes } from '#repo/fields';
import { connect, RecordStore } from '#repo/source-domain';
import { Caller, pagesOf, queriesOf } from '#repo/ui';
import { carry, holds, MayOpenRooms } from '../acting.ts';
import { GuardsLive, PeopleLive, Sessions } from '../acting-live.ts';
import { personWith } from '../ChoosePerson.ts';
import { Records } from '../records.ts';
import { Tables } from '../tables.ts';
import { besideThePage } from './beside-the-page.ts';
import { withRows } from './rows.ts';
import { PEOPLE } from './stall.ts';

const right = MayOpenRooms;
const time = Schema.Int.annotate({ admin: { kind: 'dateTime' } });
const NOON = Date.UTC(2026, 11, 28, 11);
const Named = { id: Schema.String, name: Schema.String };
const Drive = Admin.Choice({ electric: 'Electric', fuel: 'Fuel' });

const Machine = Schema.Struct({ ...Named, drive: Drive, hourly: Schema.Int });
class MachineRecord extends Records.Aggregate('Machine', {
	schema: Machine,
	right
}) {}
class Machines extends Records.Resource('Machines', {
	from: MachineRecord,
	right,
	title: 'name',
	lists: [{ of: () => Loans, through: 'machine' }]
}) {}
const toMachine = Schema.String.pipe(Admin.refersTo(() => MachineRecord.schema));

const Pack = Schema.Struct({ ...Named, drive: Drive });
class PackRecord extends Records.Aggregate('Pack', {
	schema: Pack,
	right
}) {}
class Packs extends Records.Resource('Packs', { from: PackRecord, right, title: 'name' }) {}

const Job = Schema.Struct({
	...Named,
	machineId: Schema.NullOr(toMachine),
	drive: Schema.NullOr(Drive),
	hourly: Schema.NullOr(Schema.Int),
	battery: Schema.NullOr(Admin.Choice({ full: 'Full', half: 'Half full' })),
	packId: Schema.NullOr(Schema.String.pipe(Admin.refersTo(() => PackRecord.schema)))
});
class JobRecord extends Records.Aggregate('Job', {
	schema: Job,
	right,
	offers: {
		packId: {
			follows: ['drive'],
			where: ({ record }) => (record.drive ? { drive: record.drive } : {})
		}
	},
	when: { battery: { while: { drive: ['electric'] }, needed: true } },
	derives: { drive: 'machineId.drive', hourly: 'machineId.hourly' }
}) {}
class Jobs extends Records.Resource('Jobs', { from: JobRecord, right, title: 'name' }) {}

const Turn = Schema.Struct({
	...Named,
	machineId: toMachine,
	hourly: Schema.Int,
	start: time,
	end: time
});
class TurnRecord extends Records.Aggregate('Turn', {
	schema: Turn,
	right,
	derives: { hourly: 'machineId.hourly' }
}) {}
class Turns extends Records.Resource('Turns', {
	from: TurnRecord,
	right,
	title: 'name',
	calendar: { start: 'start', end: 'end', beside: 'machineId' }
}) {}

class ShopRecord extends Records.Aggregate('Shop', { schema: Schema.Struct(Named), right }) {}
class Shops extends Records.Resource('Shops', { from: ShopRecord, right, title: 'name' }) {}
const toShop = Schema.String.pipe(Admin.refersTo(() => ShopRecord.schema));

const Display = Schema.Struct({ ...Named, machineId: toMachine, drive: Drive, shopId: toShop });
class DisplayRecord extends Records.Aggregate('Display', {
	schema: Display,
	right,
	derives: { drive: 'machineId.drive' },
	offers: {
		shopId: {
			follows: ['drive'],
			has: { taken: { through: 'shopId', where: ({ record }) => ({ drive: record.drive }) } },
			where: () => ({ taken: false })
		}
	}
}) {}
class Displays extends Records.Resource('Displays', {
	from: DisplayRecord,
	right,
	title: 'name',
	inMenu: false
}) {}

const Loan = Schema.Struct({
	machine: toMachine,
	shop: toShop,
	hourly: Schema.Int
});
class LoanRecord extends Records.Link('Loan', {
	schema: Loan,
	between: ['machine', 'shop'],
	right,
	derives: { hourly: 'machine.hourly' }
}) {}
class Loans extends Records.Resource('Loans', { from: LoanRecord, right }) {}

const Paid = Admin.Choice({ now: 'Now', later: 'Later' });
const Kind = Schema.Struct({
	...Named,
	longest: Schema.NullOr(Schema.Int),
	price: Schema.Int,
	paid: Paid
});
class KindRecord extends Records.Aggregate('Kind', {
	schema: Kind,
	right
}) {}
class Kinds extends Records.Resource('Kinds', {
	from: KindRecord,
	right,
	title: 'name',
	lists: [
		{ of: () => Rentals, through: 'kindId' },
		{ of: () => Deals, through: 'kindId' }
	]
}) {}

const toKind = Schema.NullOr(Schema.String.pipe(Admin.refersTo(() => KindRecord.schema)));
const whole = Schema.NullOr(Schema.Int);

const Rental = Schema.Struct({
	...Named,
	kindId: toKind,
	longest: Schema.NullOr(Schema.Int.check(Schema.isLessThanOrEqualTo(500))),
	price: Schema.NullOr(Schema.Int),
	hours: Schema.NullOr(Schema.Int),
	total: Schema.NullOr(Schema.Int),
	start: Schema.NullOr(time),
	end: Schema.NullOr(time),
	isLimited: Schema.Boolean,
	limit: Schema.NullOr(Schema.Int),
	paid: Schema.NullOr(Paid),
	deposit: Schema.NullOr(Schema.Int),
	discount: whole,
	due: whole
});
class RentalRecord extends Records.Aggregate('Rental', {
	schema: Rental,
	right,
	when: {
		limit: { while: { isLimited: [true] } },
		deposit: { while: { paid: ['later'] } }
	},
	access: { discount: { readOnly: ({ values }) => values.isLimited === true } }
}) {}
class Rentals extends Records.Resource('Rentals', {
	from: RentalRecord,
	right,
	title: 'name',
	copies: true,
	suggests: {
		longest: 'kindId.longest',
		price: 'kindId.price',
		limit: 'kindId.longest',
		paid: 'kindId.paid',
		deposit: 'kindId.price',
		discount: ({ name }) => (name === 'Regular' ? 5 : undefined),
		due: ({ price, deposit, discount }) =>
			price == null ? undefined : price - (deposit ?? 0) - (discount ?? 0),
		total: ({ price, hours }) => (price == null || hours == null ? undefined : price * hours),
		end: ({ start }) => (start == null ? undefined : start + 3_600_000)
	}
}) {}

const Crate = Schema.Struct({
	...Named,
	drive: Schema.NullOr(Drive),
	packId: Schema.NullOr(Schema.String.pipe(Admin.refersTo(() => PackRecord.schema))),
	tag: Schema.NullOr(Schema.String)
});
class CrateRecord extends Records.Aggregate('Crate', {
	schema: Crate,
	right,
	offers: {
		packId: {
			follows: ['drive'],
			where: ({ record }) => (record.drive ? { drive: record.drive } : {})
		}
	}
}) {}
class Crates extends Records.Resource('Crates', {
	from: CrateRecord,
	right,
	title: 'name',
	suggests: {
		drive: ({ name, packId }) => (packId === 'big' ? 'fuel' : name ? 'electric' : undefined),
		tag: ({ packId }) => (packId == null ? undefined : `For ${packId}`)
	}
}) {}

const Trip = Schema.Struct({
	...Named,
	kindId: toKind,
	hours: whole,
	start: time,
	end: time,
	price: whole,
	paid: Schema.NullOr(Paid),
	note: Schema.NullOr(Schema.String)
});
class TripRecord extends Records.Aggregate('Trip', {
	schema: Trip,
	right,
	derives: { paid: 'kindId.paid' }
}) {}
class Trips extends Records.Resource('Trips', {
	from: TripRecord,
	right,
	title: 'name',
	calendar: { start: 'start', end: 'end', beside: 'kindId', name: ['name'] },
	suggests: {
		price: 'kindId.price',
		hours: ({ start, end }) =>
			start === undefined || end === undefined ? undefined : (end - start) / 3_600_000,
		end: ({ start }) => (start === undefined ? undefined : start + 3_600_000),
		note: ({ paid }) => (paid === 'later' ? 'Collect later' : undefined)
	}
}) {}

const Deal = Schema.Struct({
	...Named,
	kindId: toKind,
	paid: Schema.NullOr(Paid),
	longest: whole,
	total: whole,
	hours: whole,
	price: whole,
	out: whole,
	back: whole,
	more: whole,
	most: whole,
	remark: Schema.NullOr(Schema.String),
	code: Schema.NullOr(Schema.String)
});
class DealRecord extends Records.Aggregate('Deal', {
	schema: Deal,
	right,
	derives: { paid: 'kindId.paid' }
}) {}
class Deals extends Records.Resource('Deals', {
	from: DealRecord,
	right,
	title: 'name',
	suggests: {
		longest: 'kindId.longest',
		price: 'kindId.price',
		total: ({ price, hours }) => (price == null || hours == null ? undefined : price * hours),
		hours: ({ longest }) => (longest == null ? undefined : Math.ceil(longest / 60)),
		out: ({ longest, back }) => (longest == null ? undefined : longest - (back ?? 0)),
		back: ({ longest, out }) => (longest == null ? undefined : longest - (out ?? 0)),
		more: ({ price, most }) => (price == null ? undefined : price + (most ?? 0)),
		most: ({ more }) => more ?? undefined,
		remark: ({ paid }) => (paid === 'later' ? 'Collect later' : undefined),
		code: ({ kindId }) => (kindId == null ? undefined : `${kindId}-1`)
	}
}) {}

const made = [
	Jobs,
	Packs,
	Machines,
	Turns,
	Shops,
	Loans,
	Displays,
	Kinds,
	Rentals,
	Crates,
	Trips,
	Deals
] as const;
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
	const answers = Latch.makeUnsafe(true);
	const line = { isDown: false, before: Effect.void };
	const sent: unknown[] = [];
	const asked: string[] = [];
	const gate = <R extends Admin.AnyResource>(resource: R) => {
		const { Source } = queriesOf(resource);
		return Layer.effect(
			Source,
			Effect.map(Source, (source) => ({
				...source,
				choices: ((...given) => {
					const { chosen } = given[1];
					if (chosen === undefined) return source.choices(...given);
					asked.push(chosen);
					if (line.isDown) return Effect.fail({ _tag: 'Unknown' });
					return Effect.andThen(Latch.await(answers), source.choices(...given));
				}) as typeof source.choices,
				run: ((...given) => {
					sent.push(given[1]);
					const { before } = line;
					line.before = Effect.void;
					return Effect.andThen(before, source.run(...given));
				}) as typeof source.run
			}))
		);
	};
	const sources = workshop
		.sources(...made)
		.pipe(Layer.provide(workshop.layer), Layer.provide(asCaller));
	const gated = Layer.mergeAll(gate(Jobs), gate(Turns), gate(Rentals), gate(Trips), gate(Deals));
	const views = pagesOf(WorkshopAdmin, {
		title: 'Workshop',
		fieldTypes,
		sources: gated.pipe(Layer.provideMerge(sources)),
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
	yield* client.CreatePack({ id: 'big', name: 'Big cell', drive: 'electric' });
	yield* client.CreatePack({ id: 'can', name: 'Can', drive: 'fuel' });
	yield* client.CreatePack({ id: 'drum', name: 'Drum', drive: 'fuel' });
	yield* client.CreateTurn({
		id: 'cut',
		name: 'First cut',
		machineId: 'saw',
		start: NOON,
		end: NOON + 3_600_000
	});
	yield* client.CreateShop({ id: 'north', name: 'North shop' });
	yield* client.CreateShop({ id: 'south', name: 'South shop' });
	yield* client.CreateShop({ id: 'west', name: 'West shop' });
	yield* client.CreateDisplay({
		id: 'window',
		name: 'Window',
		machineId: 'saw',
		shopId: 'north'
	});
	yield* client.AddLoan({ machine: ['saw'], shop: ['north'] });
	yield* client.CreateJob({
		id: 'belt',
		name: 'New belt',
		machineId: 'mower',
		battery: null,
		packId: null
	});
	yield* client.JobDetails({ id: 'belt' });
	const kinds = [
		{ id: 'bike', name: 'Bike', longest: 240, price: 5, paid: 'now' },
		{ id: 'boat', name: 'Boat', longest: 90, price: 20, paid: 'later' },
		{ id: 'cart', name: 'Cart', longest: null, price: 3, paid: 'now' },
		{ id: 'ship', name: 'Ship', longest: 900, price: 80, paid: 'now' },
		{ id: 'van', name: 'Van', longest: 60, price: 20, paid: 'now' }
	] as const;
	yield* Effect.forEach(kinds, (kind) => client.CreateKind(kind));
	yield* client.CreateRental({
		id: 'tour',
		name: 'City tour',
		kindId: 'bike',
		longest: 60,
		isLimited: false
	});
	yield* client.CreateRental({
		id: 'ferry',
		name: 'Ferry',
		price: 20,
		hours: 2,
		start: NOON,
		isLimited: false
	});
	yield* client.CreateRental({
		id: 'lake',
		name: 'Lake',
		price: 30,
		discount: 10,
		isLimited: false
	});
	yield* client.UpdateRental({ id: 'lake', revision: 1, changes: { isLimited: true } });
	yield* client.RentalDetails({ id: 'lake' });
	yield* client.RentalDetails({ id: 'tour' });
	const changeJob = Effect.fn(function* (changes: {
		readonly machineId?: string | null;
		readonly battery?: 'full' | 'half' | null;
		readonly packId?: string | null;
		readonly name?: string;
	}) {
		const found = yield* client.JobDetails({ id: 'belt' });
		const revision = found?.record.revision ?? 0;
		yield* client.UpdateJob({ id: 'belt', revision, changes });
		yield* client.JobDetails({ id: 'belt' });
	});
	const changeRental = Effect.fn(function* (changes: {
		readonly name?: string;
		readonly kindId?: string;
		readonly price?: number;
		readonly hours?: number;
	}) {
		const found = yield* client.RentalDetails({ id: 'tour' });
		const revision = found?.record.revision ?? 0;
		yield* client.UpdateRental({ id: 'tour', revision, changes });
		yield* client.RentalDetails({ id: 'tour' });
	});
	const storedJob = Effect.map(client.JobDetails({ id: 'belt' }), (found) => found?.record);
	const archiveMachine = (id: string) => client.ArchiveMachine({ id });
	return { views, changeJob, changeRental, storedJob, archiveMachine, answers, line, sent, asked };
});
