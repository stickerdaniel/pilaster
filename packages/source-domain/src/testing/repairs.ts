import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import * as Admin from '#repo/core/internal';
import {
	FieldClosed,
	RecordArchived,
	RecordMissing,
	RecordUnfit,
	ReferenceRefused,
	snapshotOf
} from '../index.ts';
import {
	guards,
	MayOpenRepairs,
	MayPlan,
	Named,
	opens,
	Records,
	seldom,
	type Someone
} from './asking.ts';

const Text = Schema.String.pipe(Schema.withDecodingDefaultKey(Effect.succeed('')));
const Drive = Admin.Choice({ electric: 'Electric', fuel: 'Fuel' });
const { hidden } = seldom('drive');
const inSight = ({ lacks }: Someone) => (lacks.includes('south') ? { area: 'north' } : {});

class ShopRecord extends Records.Aggregate('Shop', {
	schema: Schema.Struct(Named),
	right: MayPlan
}) {}
export class Shops extends Records.Resource('Shops', {
	from: ShopRecord,
	right: opens,
	title: 'name'
}) {}

const Machine = Schema.Struct({
	...Named,
	drive: Schema.NullOr(Drive),
	insured: Schema.Boolean,
	longest: Schema.NullOr(Schema.Int),
	hourly: Schema.Int,
	area: Schema.String,
	secret: Schema.Boolean
});
class MachineRecord extends Records.Aggregate('Machine', {
	schema: Machine,
	right: MayPlan,
	sees: ({ lacks }) => (lacks.includes('secrets') ? { secret: false } : {})
}) {}
export class Machines extends Records.Resource('Machines', {
	from: MachineRecord,
	right: opens,
	title: 'name'
}) {}
const machineId = Schema.String.pipe(Admin.refersTo(() => MachineRecord.schema));

const Repair = Schema.Struct({
	...Named,
	shop: Text,
	battery: Schema.NullOr(Admin.Choice({ full: 'Full', half: 'Half full', flat: 'Flat' })),
	machineId,
	drive: Schema.NullOr(Drive),
	insured: Schema.NullOr(Schema.Boolean),
	longest: Schema.NullOr(Schema.Int.check(Schema.isLessThanOrEqualTo(240))),
	area: Schema.NullOr(Schema.String),
	hours: Schema.Int.pipe(Schema.withDecodingDefaultKey(Effect.succeed(0))),
	isLent: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
	lentId: Schema.NullOr(machineId),
	lentDrive: Schema.NullOr(Drive)
}).check(
	Schema.makeFilter(
		({ hours, longest }) =>
			longest === null ||
			hours <= longest || { path: ['longest'], issue: 'The machine runs for less time.' }
	)
);
const rejects = [
	RecordMissing,
	RecordArchived,
	FieldClosed,
	RecordUnfit,
	ReferenceRefused
] as const;
class MachineSwapped extends Domain.Event('MachineSwapped', snapshotOf(Repair)) {}
class SwapMachine extends Domain.Command('SwapMachine', {
	middleware: guards,
	input: { id: Schema.String, machineId },
	events: [MachineSwapped],
	rejects
}) {}
class MachineMoved extends Domain.Event('MachineMoved', snapshotOf(Repair)) {}
class MoveMachine extends Domain.Command('MoveMachine', {
	middleware: guards,
	input: { id: Schema.String, to: Schema.String },
	events: [MachineMoved],
	rejects
}) {}
class DriveSet extends Domain.Event('DriveSet', snapshotOf(Repair)) {}
class SetDrive extends Domain.Command('SetDrive', {
	middleware: guards,
	input: { id: Schema.String },
	events: [DriveSet],
	rejects
}) {}
export class RepairRecord extends Records.Aggregate('Repair', {
	schema: Repair,
	right: MayPlan,
	sees: inSight,
	access: {
		battery: { hidden, readOnly: seldom('battery').readOnly },
		machineId: seldom('machine'),
		drive: { hidden },
		insured: { hidden },
		longest: { hidden },
		area: { hidden }
	},
	offers: { machineId: { follows: ['shop'], where: () => ({}) } },
	when: {
		battery: { while: { drive: ['electric'] }, needed: true },
		lentId: { while: { isLent: [true] } }
	},
	derives: {
		drive: 'machineId.drive',
		insured: 'machineId.insured',
		longest: 'machineId.longest',
		area: 'machineId.area',
		lentDrive: 'lentId.drive'
	},
	commands: [SwapMachine, MoveMachine, SetDrive],
	decide: {
		SwapMachine: (repair, { machineId }) => ({ ...repair, machineId }),
		MoveMachine: (_, { to }) => ({ machineId: to }),
		SetDrive: () => ({ drive: 'fuel' as const })
	}
}) {}
const Swap = Admin.Action('SwapMachine', {
	command: SwapMachine,
	right: MayPlan,
	on: RepairRecord.schema,
	title: 'Swap the machine',
	many: true,
	titleOfMany: (count) => `Swap ${count} machines`,
	given: { id: 'id' }
});
export class Repairs extends Records.Resource('Repairs', {
	from: RepairRecord,
	right: { ...opens, record: MayOpenRepairs },
	title: 'name',
	actions: [Swap],
	imports: { right: MayPlan, by: 'name' }
}) {}

const Rental = Schema.Struct({ ...Named, machineId, hourly: Schema.Int });
class RentalRecord extends Records.Aggregate('Rental', {
	schema: Rental,
	right: MayPlan,
	derives: { hourly: 'machineId.hourly' }
}) {}
export class Rentals extends Records.Resource('Rentals', {
	from: RentalRecord,
	right: opens,
	title: 'name'
}) {}

const Hire = Schema.Struct({
	...Named,
	machineId,
	drive: Schema.NullOr(Drive),
	longest: Schema.NullOr(Schema.Int.check(Schema.isLessThanOrEqualTo(240))),
	hours: Schema.NullOr(Schema.Int)
});
class HireRecord extends Records.Aggregate('Hire', {
	schema: Hire,
	right: MayPlan,
	access: { drive: seldom('drive'), machineId: seldom('machine') }
}) {}
export class Hires extends Records.Resource('Hires', {
	from: HireRecord,
	right: opens,
	title: 'name',
	suggests: {
		drive: 'machineId.drive',
		longest: 'machineId.longest',
		hours: ({ longest }) => longest ?? 1
	},
	imports: { right: MayPlan, by: 'name' }
}) {}

const Offer = Schema.Struct({
	...Named,
	machineId: Schema.NullOr(machineId),
	drive: Schema.NullOr(Drive),
	battery: Schema.NullOr(Schema.String)
});
class MachineReturned extends Domain.Event('MachineReturned', snapshotOf(Offer)) {}
class ReturnMachine extends Domain.Command('ReturnMachine', {
	middleware: guards,
	input: { id: Schema.String },
	events: [MachineReturned],
	rejects
}) {}
class OfferRecord extends Records.Aggregate('Offer', {
	schema: Offer,
	right: MayPlan,
	when: { battery: { while: { drive: ['electric', null] } } },
	derives: { drive: 'machineId.drive' },
	commands: [ReturnMachine],
	decide: { ReturnMachine: () => ({ machineId: null }) }
}) {}
export class Offers extends Records.Resource('Offers', {
	from: OfferRecord,
	right: opens,
	title: 'name'
}) {}

const Loan = Schema.Struct({
	machine: machineId,
	shop: Schema.String.pipe(Admin.refersTo(() => ShopRecord.schema)),
	hourly: Schema.NullOr(Schema.Int),
	area: Schema.NullOr(Schema.String),
	note: Text
});
export class LoanRecord extends Records.Link('Loan', {
	schema: Loan,
	between: ['machine', 'shop'],
	right: MayPlan,
	sees: inSight,
	derives: { hourly: 'machine.hourly', area: 'machine.area' }
}) {}
export class Loans extends Records.Resource('Loans', { from: LoanRecord, right: opens }) {}
