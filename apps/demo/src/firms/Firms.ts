import { MayOpenRooms } from '../acting.ts';
import { Records } from '../records.ts';
import { FirmRecord } from './firm.ts';
import { Quotes } from './Quotes.ts';

export class Firms extends Records.Resource('Firms', {
	from: FirmRecord,
	right: MayOpenRooms,
	inMenu: false,
	title: 'name',
	subtitle: 'city',
	search: ['name', 'city'],
	sorts: ['name', 'city'],
	sort: { by: 'createdAt', descending: true },
	list: ['name', 'city', 'contact', 'createdAt'],
	lists: [{ of: () => Quotes, through: 'firm' }]
}) {}
