import * as Domain from '@alchemy.run/domain';
import * as Admin from 'pilaster';
import { Coupons } from './coupons.ts';
import { Customers } from './customers.ts';
import { Orders } from './orders.ts';
import { Products } from './products.ts';
import { Records } from './records.ts';
import { Income, IncomePerDay, Ordered, Sales } from './sales.ts';

export const resources = Records.all(Orders, Customers, Products, Coupons);
export class Shop extends Domain.Model('Shop', resources) {}
export class ShopApi extends Domain.Api('ShopApi', { model: Shop }) {}
export class ShopAdmin extends Admin.Panel('ShopAdmin', {
	serves: ShopApi,
	resources: [Orders, Customers, Products, Coupons],
	dashboards: [Sales],
	cards: [
		{ inRowsOf: Products, through: 'productId', metrics: [Ordered] },
		{ besideListOf: Orders, metrics: [IncomePerDay, Income] },
		{ onRecordsOf: Products, through: 'productId', metrics: [IncomePerDay] }
	]
}) {}

export { Coupons, Customers, Orders, Products };
