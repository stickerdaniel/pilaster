import * as Schema from 'effect/Schema';
import * as Admin from 'pilaster';
import { Records } from './records.ts';
import { SignedIn } from './session.ts';

const Product = Schema.Struct({
	id: Schema.String,
	name: Schema.String.check(Schema.isNonEmpty()),
	sku: Schema.String.annotate({ title: 'SKU', admin: { as: 'id' } }),
	category: Admin.Choice({ paper: 'Paper', writing: 'Writing', desk: 'Desk', kitchen: 'Kitchen' }),
	price: Admin.Money('EUR'),
	stock: Schema.Int.annotate({ title: 'In stock' }),
	supplier: Schema.String,
	weight: Schema.Int.annotate({ title: 'Weight in g' }),
	description: Schema.String.annotate({ admin: { kind: 'markdown' } }),
	state: Admin.Choice({ draft: 'Draft', onSale: 'On sale', soldOut: 'Sold out' }).annotate({
		admin: {
			as: 'badge',
			variants: { draft: 'secondary', onSale: 'success', soldOut: 'destructive' }
		}
	})
});

export class ProductRecord extends Records.Aggregate('Product', {
	schema: Product,
	right: SignedIn,
	access: {
		price: {
			readOnly: ({ person, values }) => person.role !== 'office' && values.price !== undefined
		}
	}
}) {}
