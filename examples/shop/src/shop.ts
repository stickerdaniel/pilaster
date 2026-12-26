import * as Domain from '@alchemy.run/domain';
import * as Schema from 'effect/Schema';
import * as Admin from 'admin-panel';
import { recordsOf } from 'admin-panel/domain';
import { CurrentPerson, SignedIn } from './session.ts';

export const holds = () => () => true;
const Records = recordsOf({ session: SignedIn, person: CurrentPerson, holds });

const Product = Schema.Struct({
	id: Schema.String,
	name: Schema.String.check(Schema.isNonEmpty()),
	price: Schema.Number.check(Admin.isDecimal(2)).annotate({ title: 'Price in €' }),
	state: Admin.Choice({ draft: 'Draft', onSale: 'On sale', soldOut: 'Sold out' })
});

export class ProductRecord extends Records.Aggregate('Product', {
	schema: Product,
	right: SignedIn
}) {}

export class Products extends Records.Resource('Products', {
	from: ProductRecord,
	right: SignedIn,
	title: 'name',
	search: ['name'],
	filters: ['state'],
	sorts: ['name', 'price']
}) {}

export const resources = Records.all(Products);
export class Shop extends Domain.Model('Shop', resources) {}
export class ShopApi extends Domain.Api('ShopApi', { model: Shop }) {}
export class ShopAdmin extends Admin.Panel('ShopAdmin', {
	serves: ShopApi,
	resources: [Products]
}) {}
