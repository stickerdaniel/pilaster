import { Orders } from './orders.ts';
import { ProductRecord } from './product.ts';
import { Records } from './records.ts';
import { SignedIn } from './session.ts';

export class Products extends Records.Resource('Products', {
	from: ProductRecord,
	right: SignedIn,
	title: 'name',
	search: ['name', 'sku'],
	filters: ['state', 'category', 'stock', 'price'],
	sorts: ['name', 'price', 'stock'],
	list: ['name', 'category', 'price', 'stock', 'state'],
	editInList: ['price', 'stock'],
	detail: ['sku', 'category', 'price', 'stock', 'supplier', 'weight', 'description'],
	lists: [{ of: () => Orders, through: 'productId' }]
}) {}
