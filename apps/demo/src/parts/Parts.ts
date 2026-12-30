import * as Admin from '#repo/core';
import { MayChangeRooms, MayOpenRooms } from '../acting.ts';
import { Records } from '../records.ts';
import { Repairs } from '../repairs/Repairs.ts';
import { PartRecord, ShowPart } from './part.ts';
import { PartsReport } from './report.ts';

class Show extends Admin.Action('Show', {
	command: ShowPart,
	right: MayChangeRooms,
	on: PartRecord.schema,
	many: true,
	ask: false,
	title: 'Show to everybody',
	titleOfMany: (count) =>
		`Show ${count.toLocaleString('en')} ${count === 1 ? 'part' : 'parts'} to everybody`,
	when: { internal: [true], archived: [false] },
	given: { id: 'id' },
	sets: { internal: false },
	done: 'shown to everybody',
	refusals: {
		PriceMissing: { text: () => 'It has no price yet.' },
		AlreadyShown: {
			current: () => ({ internal: false }),
			text: () => 'Everybody sees it already.'
		}
	}
}) {}

export class Parts extends Records.Resource('Parts', {
	from: PartRecord,
	right: MayOpenRooms,
	title: 'name',
	copies: true,
	search: ['name'],
	filters: ['internal'],
	sorts: ['name', 'price', 'internal'],
	list: ['name', 'photo', 'pictures', 'price', 'sizes', 'internal'],
	widths: { name: 140, photo: 70, pictures: 130, price: 104, sizes: 80 },
	detail: [
		'name',
		'photo',
		'price',
		'madeIn',
		'shopPage',
		'dataSheet',
		'sizes',
		'pictures',
		'internal',
		'id'
	],
	actions: [Show, PartsReport],
	exports: MayChangeRooms,
	imports: { right: MayChangeRooms, by: 'name' },
	lists: [{ of: () => Repairs, through: 'partIds' }]
}) {}
