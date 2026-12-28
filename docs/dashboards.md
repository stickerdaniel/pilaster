# Dashboards

A dashboard has numbers from your lists, such as the orders of the last 30 days. Each number counts the records that the person may see, and its link leads to the list with exactly these records.

## Count the records of a resource

A metric belongs to one resource. `Orders` is the resource from [Resources](resources.md) with the time of the order, and `filters` has this time and the pieces. This is `orders.ts`:

```ts orders.ts
import * as Schema from 'effect/Schema';
import * as Admin from 'pilaster';
import { Records } from './records.ts';
import { SignedIn } from './session.ts';
import { ProductRecord } from './shop.ts';

const Order = Schema.Struct({
	id: Schema.String,
	productId: Schema.String.pipe(Admin.refersTo(() => ProductRecord.schema)),
	at: Schema.Int.annotate({ title: 'Ordered', admin: { kind: 'dateTime' } }),
	pieces: Schema.Int,
	paid: Schema.Boolean
});

export class OrderRecord extends Records.Aggregate('Order', {
	schema: Order,
	right: SignedIn
}) {}

export class Orders extends Records.Resource('Orders', {
	from: OrderRecord,
	right: SignedIn,
	title: 'productId',
	filters: ['paid', 'at', 'pieces'],
	sorts: ['at']
}) {}
```

The metrics and their dashboard are in `sales.ts`:

```ts sales.ts
import * as Admin from 'pilaster';
import { Orders } from './orders.ts';

export class ToPay extends Admin.Metric('ToPay', {
	of: Orders,
	title: 'Orders to pay',
	filters: { paid: [false] }
}) {}

export class Ordered extends Admin.Metric('Ordered', {
	of: Orders,
	title: 'New orders',
	period: 'at',
	better: 'more'
}) {}

export class Bulk extends Admin.Metric('Bulk', {
	of: Orders,
	title: 'Orders of 50 pieces or more',
	filters: { pieces: [{ from: 50 }] },
	period: 'at'
}) {}

export class PerProduct extends Admin.Metric('PerProduct', {
	of: Orders,
	title: 'New orders per product',
	period: 'at',
	by: 'productId'
}) {}

export class Sales extends Admin.Dashboard('Sales', {
	metrics: [ToPay, Ordered, Bulk, PerProduct],
	startsWith: 'last 30 days'
}) {}
```

The panel names the dashboard. This is `panel.ts`:

```ts panel.ts
import * as Domain from '@alchemy.run/domain';
import * as Admin from 'pilaster';
import { Orders } from './orders.ts';
import { Records } from './records.ts';
import { Sales } from './sales.ts';
import { Products } from './shop.ts';

export const resources = Records.all(Products, Orders);
export class Shop extends Domain.Model('Shop', resources) {}
export class ShopApi extends Domain.Api('ShopApi', { model: Shop }) {}
export class ShopAdmin extends Admin.Panel('ShopAdmin', {
	serves: ShopApi,
	resources: [Products, Orders],
	dashboards: [Sales]
}) {}
```

## Options of a metric

`of` is required.

| Option    | What it sets                                                                         | Without it                       |
| --------- | ------------------------------------------------------------------------------------ | -------------------------------- |
| `of`      | the resource with the records                                                        |                                  |
| `title`   | the heading of the card                                                              | made from the name of the metric |
| `help`    | a sentence behind the button next to the heading                                     | no button                        |
| `filters` | a list of [values](resources.md#filter-a-list) for each filter that the metric needs | all records                      |
| `period`  | the time that falls into the period, one of the `filters`                            | the count of now                 |
| `better`  | `'more'` or `'less'`, the direction with the green number                            | a change without a color         |
| `by`      | a choice, yes or no, or a relation that splits the count in parts                    | one number                       |

## Options of a dashboard

| Option       | What it sets                          | Without it                                       |
| ------------ | ------------------------------------- | ------------------------------------------------ |
| `metrics`    | the cards in their order              |                                                  |
| `title`      | the heading and the entry in the menu | made from the name of the dashboard              |
| `periods`    | the periods to choose from            | the last 7, 30 or 90 days and the last 12 months |
| `startsWith` | the period at the start               | the first one of `periods`                       |

## What a person sees

- The first dashboard is the first page after the sign-in.
- A card needs both rights of its resource. A person without them has the dashboard without this card, and a person without any card has their first list as the first page.
- A card with a period also has the number of the days before, and the change in percent. Each period ends now, so an order with a later time is in no period.
- An open page has new numbers within about five seconds.
