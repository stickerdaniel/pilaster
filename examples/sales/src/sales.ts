import * as Admin from 'pilaster';
import { Orders } from './orders.ts';

export class Ordered extends Admin.Metric('Ordered', {
	of: Orders,
	title: 'New orders',
	period: 'at',
	better: 'more'
}) {}

export class Income extends Admin.Metric('Income', {
	of: Orders,
	filters: { payment: ['paid'] },
	period: 'at',
	sum: 'total',
	goal: 50_000
}) {}

export class MeanOrder extends Admin.Metric('MeanOrder', {
	of: Orders,
	title: 'Average order',
	period: 'at',
	average: 'total',
	better: 'more'
}) {}

export class IncomePerDay extends Admin.Metric('IncomePerDay', {
	of: Orders,
	title: 'Income over time',
	filters: { payment: ['paid'] },
	period: 'at',
	sum: 'total',
	trend: true,
	better: 'more'
}) {}

export class PerProduct extends Admin.Metric('PerProduct', {
	of: Orders,
	title: 'Orders by product',
	period: 'at',
	by: 'productId'
}) {}

export class Sales extends Admin.Dashboard('Sales', {
	metrics: [Income, Ordered, MeanOrder, IncomePerDay, PerProduct],
	startsWith: 'last 30 days'
}) {}
