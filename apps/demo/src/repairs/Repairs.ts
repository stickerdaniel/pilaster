import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import * as Admin from '#repo/core';
import { Choices, refersTo, Tags } from '#repo/core';
import { RecordArchived, RecordMissing, snapshotOf } from '#repo/source-domain';
import { ActingPerson, MayChangeRooms, MayOpenRooms } from '../acting.ts';
import { dayOf } from '../day.ts';
import { PartRecord } from '../parts/part.ts';
import { Records } from '../records.ts';
import { Room } from '../room.ts';

const NOTHING = Effect.succeed([]);

const Day = Schema.String.check(Schema.isPattern(/^\d{4}-\d\d-\d\d$/));

const Repair = Schema.Struct({
	id: Schema.String.annotate({ title: 'ID', admin: { as: 'id' } }),
	title: Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(80)),
	roomId: Schema.String.pipe(refersTo(() => Room)),
	description: Schema.String.check(Schema.isMaxLength(1000)).annotate({
		admin: { kind: 'markdown' }
	}),
	cost: Schema.NullOr(
		Schema.Int.check(
			Schema.isBetween(
				{ minimum: 0, maximum: 100_000 },
				{ message: 'Enter a whole number from 0 to 100,000.' }
			)
		)
	).annotate({ title: 'Cost in coins', admin: { help: 'Leave empty until there is an offer.' } }),
	due: Schema.NullOr(Day).annotate({
		title: 'Due on',
		admin: { kind: 'date' }
	}),
	affects: Choices({
		light: 'Light',
		heating: 'Heating',
		water: 'Water',
		access: 'Access',
		noise: 'Noise'
	}).pipe(Schema.withDecodingDefaultKey(NOTHING)),
	trades: Choices({
		electrics: 'Electrics',
		plumbing: 'Plumbing',
		carpentry: 'Carpentry',
		locks: 'Locks',
		painting: 'Painting',
		flooring: 'Flooring',
		glazing: 'Glazing',
		network: 'Network'
	}).pipe(Schema.withDecodingDefaultKey(NOTHING)),
	partIds: Schema.Array(Schema.String.pipe(refersTo(() => PartRecord.schema))).pipe(
		Schema.withDecodingDefaultKey(NOTHING)
	),
	tags: Tags({ most: 5 })
		.annotate({ admin: { help: 'Words that help to find similar repairs.' } })
		.pipe(Schema.withDecodingDefaultKey(NOTHING)),
	internal: Schema.Boolean.annotate({ admin: { help: 'Only the office sees an internal repair.' } })
});

class RepairPlanned extends Domain.Event('RepairPlanned', snapshotOf(Repair)) {}
class OfferMissing extends Domain.Rejection('OfferMissing') {}

class PlanRepair extends Domain.Command('PlanRepair', {
	middleware: [ActingPerson, MayChangeRooms],
	input: { id: Schema.String, due: Day },
	events: [RepairPlanned],
	rejects: [RecordMissing, RecordArchived, OfferMissing]
}) {}

export class RepairRecord extends Records.Aggregate('Repair', {
	schema: Repair,
	right: MayOpenRooms,
	sees: ({ role }) => (role === 'office' ? {} : { internal: false }),
	commands: [PlanRepair],
	decide: {
		PlanRepair: ({ cost }, { due }) => (cost === null ? new OfferMissing() : { due })
	}
}) {}

class Plan extends Admin.Action('Plan', {
	command: PlanRepair,
	right: MayChangeRooms,
	on: RepairRecord.schema,
	many: true,
	title: 'Plan repair',
	when: { archived: [false] },
	given: { id: 'id' },
	done: 'planned',
	refusals: { OfferMissing: { text: () => 'It has no offer yet.' } }
}) {}

class Overdue extends Records.Lens('Overdue', {
	from: RepairRecord,
	help: 'The day that they were due on has passed.',
	right: MayChangeRooms,
	where: ({ now }) => ({ due: { lt: dayOf(now) } }),
	list: ['title', 'due', 'roomId', 'cost'],
	sort: { by: 'due' },
	filters: ['cost', 'internal'],
	actions: [Plan]
}) {}

class ArchivedByMe extends Records.Lens('ArchivedByMe', {
	from: RepairRecord,
	title: 'Archived by me',
	right: MayChangeRooms,
	where: ({ person }) => ({ archived: true, archivedBy: person.name }),
	sort: { by: 'archivedAt', descending: true },
	list: ['title', 'roomId', 'archivedAt']
}) {}

export class Repairs extends Records.Resource('Repairs', {
	from: RepairRecord,
	right: MayOpenRooms,
	title: 'title',
	search: ['title', 'roomId', 'partIds'],
	filters: ['internal', 'cost', 'due', 'description'],
	sorts: ['due', 'title', 'cost'],
	list: ['title', 'roomId', 'due', 'cost', 'trades', 'partIds'],
	editInList: ['title', 'roomId', 'due', 'cost', 'internal'],
	detail: [
		'title',
		'roomId',
		'due',
		'cost',
		'affects',
		'trades',
		'partIds',
		'tags',
		'internal',
		'description',
		'id'
	],
	actions: [Plan],
	onMany: ['Archive', 'Restore'],
	exports: MayChangeRooms,
	lenses: [Overdue, ArchivedByMe]
}) {}
