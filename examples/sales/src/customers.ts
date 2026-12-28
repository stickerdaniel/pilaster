import { CustomerRecord } from './customer.ts';
import { Orders } from './orders.ts';
import { Records } from './records.ts';
import { SignedIn } from './session.ts';

export class Customers extends Records.Resource('Customers', {
	from: CustomerRecord,
	right: SignedIn,
	title: 'name',
	search: ['name', 'email', 'city'],
	sorts: ['name', 'city'],
	lists: [{ of: () => Orders, through: 'customerId' }]
}) {}
