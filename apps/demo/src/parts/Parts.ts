import { MayOpenRooms } from '../acting.ts';
import { Records } from '../records.ts';
import { Repairs } from '../repairs/Repairs.ts';
import { PartRecord } from './part.ts';

export class Parts extends Records.Resource('Parts', {
	from: PartRecord,
	right: MayOpenRooms,
	title: 'name',
	search: ['name'],
	sorts: ['name'],
	list: ['name', 'internal'],
	detail: ['name', 'internal', 'id'],
	lists: [{ of: () => Repairs, through: 'partIds' }]
}) {}
