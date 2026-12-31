import * as Admin from '#repo/core';
import { MayChangeRooms, MayOpenRooms } from '../acting.ts';
import { dayOf } from '../day.ts';
import { Quotes } from '../firms/Quotes.ts';
import { Records } from '../records.ts';
import { PlanRepair, RepairRecord } from './repair.ts';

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

export class Overdue extends Records.Lens('Overdue', {
	from: RepairRecord,
	help: 'The day that they were due on has passed.',
	right: MayChangeRooms,
	where: ({ now }) => ({ due: { lt: dayOf(now) } }),
	list: ['title', 'due', 'roomId', 'cost'],
	sort: { by: 'due' },
	filters: ['cost', 'internal'],
	actions: [Plan],
	waits: true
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
	filters: ['internal', 'cost', 'due', 'description', 'trades', 'tags'],
	sorts: ['due', 'title', 'cost'],
	list: ['title', 'roomId', 'due', 'cost', 'trades', 'partIds'],
	widths: { trades: 190 },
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
	lists: [{ of: () => Quotes, through: 'repair' }],
	lenses: [Overdue, ArchivedByMe]
}) {}
