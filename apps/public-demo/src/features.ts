export interface Feature {
	readonly title: string;
	readonly where: string;
	readonly path: string;
	readonly person?: 'grace';
	readonly heading?: string;
}

export const FEATURES: ReadonlyArray<{
	readonly title: string;
	readonly features: readonly Feature[];
}> = [
	{
		title: 'Records',
		features: [
			{ title: 'Search, filter and sort', where: 'Orders', path: 'orders' },
			{ title: 'Change a value in the list', where: 'Products', path: 'products' },
			{
				title: 'The history of a record',
				where: 'Desk lamp',
				path: 'products/desk-lamp',
				heading: 'History'
			},
			{ title: 'Archive and restore', where: 'Customers', path: 'customers' }
		]
	},
	{
		title: 'Work',
		features: [
			{ title: 'One action on many records', where: 'Orders', path: 'orders' },
			{ title: 'A list for one task', where: 'To ship', path: 'to-ship' },
			{ title: 'Import a file', where: 'Products', path: 'products/import' },
			{ title: 'Export a list', where: 'Products', path: 'products' }
		]
	},
	{
		title: 'Numbers',
		features: [
			{ title: 'Goals, sums and trends', where: 'Sales', path: 'sales' },
			{ title: 'Numbers in each row', where: 'Products', path: 'products' },
			{
				title: 'Numbers on a record',
				where: 'Desk lamp',
				path: 'products/desk-lamp',
				heading: 'Income over time'
			}
		]
	},
	{
		title: 'People',
		features: [
			{
				title: 'The rights of a second person',
				where: 'Products, as Grace',
				path: 'products',
				person: 'grace'
			}
		]
	}
];

export const ONLY_IN_DOCS = [
	{ title: 'Calendars', page: 'calendars.md' },
	{ title: 'Files and pictures', page: 'files.md' },
	{ title: 'Notices', page: 'notices.md' },
	{ title: 'Pages of your own', page: 'pages.md' },
	{ title: 'Postgres', page: 'storage.md' }
];

export const CODE: ReadonlyArray<{
	readonly path: string;
	readonly files: ReadonlyArray<{ readonly name: string; readonly holds: string }>;
}> = [
	{
		path: 'orders',
		files: [{ name: 'orders.ts', holds: 'The record, its list and "Ship order"' }]
	},
	{
		path: 'to-ship',
		files: [{ name: 'orders.ts', holds: 'The record, its lists and "Ship order"' }]
	},
	{
		path: 'products',
		files: [
			{ name: 'product.ts', holds: 'The record and who may change it' },
			{ name: 'products.ts', holds: 'The list, the page and the import' }
		]
	},
	{
		path: 'customers',
		files: [
			{ name: 'customer.ts', holds: 'The record' },
			{ name: 'customers.ts', holds: 'The list and the page' }
		]
	},
	{ path: 'coupons', files: [{ name: 'coupons.ts', holds: 'The record and its list' }] },
	{
		path: '',
		files: [
			{ name: 'sales.ts', holds: 'The cards of this dashboard' },
			{ name: 'orders.ts', holds: 'The orders that they count' }
		]
	}
];
