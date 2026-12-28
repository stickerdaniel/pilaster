# Dashboards

A dashboard has numbers from your lists, such as the orders of the last 30 days, what they add up to and how many came each day. Each number takes the records that the person may see, and its link leads to the list with exactly these records.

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
	total: Admin.Money('EUR'),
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

export class PerDay extends Admin.Metric('PerDay', {
	of: Orders,
	title: 'Orders over time',
	period: 'at',
	trend: true
}) {}

export class Income extends Admin.Metric('Income', {
	of: Orders,
	filters: { paid: [true] },
	period: 'at',
	sum: 'total',
	goal: 50_000
}) {}

export class MeanOrder extends Admin.Metric('MeanOrder', {
	of: Orders,
	title: 'Average order',
	period: 'at',
	average: 'total'
}) {}

export class Sales extends Admin.Dashboard('Sales', {
	metrics: [ToPay, Ordered, Bulk, Income, MeanOrder, PerDay, PerProduct],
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
| `by`      | a choice, yes or no, or a relation that splits the number in parts                   | one number                       |
| `sum`     | a number of the record that the card adds up                                         | the count of the records         |
| `average` | a number of the record whose average the card shows                                  | the count of the records         |
| `trend`   | `true` draws the `period` as a chart with one bar per step                           | the number alone                 |
| `goal`    | a number above 0, for the bar that shows how far the number is                       | no bar                           |

A metric has one of `sum` and `average`, and one of `by`, `trend` and `goal`. The TypeScript types refuse the rest.

## Add up a field

- `sum` and `average` take any field with a number, except a time. A record without a value counts for neither.
- `Admin.Money` gives the number its currency and its decimals, in the language of the page.
- The average of one record is the value of this record. Close a field with a [rule for `hidden`](rights.md) when a person may not know it. The server then refuses the sum and the average to this person, and the dashboard leaves the card out.

## Draw a trend

The number of the card is the sum of its bars, or the average over all of its records. The steps follow from the period:

| Period                     | One bar is | An example                       |
| -------------------------- | ---------- | -------------------------------- |
| the last 7 days or 30 days | a day      | 30 bars                          |
| the last 90 days           | seven days | 13 bars, the last one ends today |
| the last 12 months         | a month    | the first month is cut           |

- A day begins at midnight where the person is.
- A step without records is a zero in a count or a sum, and a gap in an average.
- A finger, a pointer or an arrow key on a bar shows its days and its value. The chart is one stop for Tab.

A metric with a trend counts whole days, today among them. A metric without one counts back from this moment. At 14:00, "last 30 days" without a trend begins 30 days ago at 14:00, and with a trend at the midnight after that. An order from 15:00 of that day is in the first number and not in the second. Each card leads to the list with as many records as it counted.

A trend needs a time of the record in `filters`, and `filterAs` leaves this filter as it is.

## Colors of a status

The parts of a choice with [`variants`](fields.md) have the color of their badge in the list, and their name stands next to the bar.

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
- An open page has new numbers within about five seconds, and a trend within about a minute.
- A card whose sum, average or trend did not arrive says so and has the button "Try again".

## A resource with queries of your own

A resource with a `tally` of your own counts. For `sum`, `average` and `trend`, its query answers with `Admin.TallyWithFigure`, and TypeScript names this schema at a metric that needs it. The query takes the words that it knows, and refuses any other by its name. This is `visits.ts`, whose tally knows a trend and a sum:

```ts visits.ts
import * as Domain from '@alchemy.run/domain';
import * as Clock from 'effect/Clock';
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import * as Admin from 'pilaster';
import { oneOf, tallyOf, trendOf, type Table } from 'pilaster/domain';

const Visit = Schema.Struct({
	id: Schema.String,
	at: Schema.Int.annotate({ admin: { kind: 'dateTime' } }),
	minutes: Schema.Int
});

const input = {
	search: Schema.String,
	filters: Schema.Struct({ at: Schema.optionalKey(Admin.filterOf(Visit.fields.at)) }),
	by: Schema.Null,
	sum: Schema.optionalKey(Schema.Literal('minutes')),
	trend: Schema.optionalKey(Admin.Trend)
};

export class VisitTally extends Domain.Query('VisitTally', {
	input,
	success: Admin.TallyWithFigure
}) {}

export const tally = Effect.fn(function* (
	visits: Table<typeof Visit.Type>,
	{ filters, sum, trend }: (typeof VisitTally)['~input']
) {
	const now = yield* Clock.currentTimeMillis;
	const steps = trend && trendOf(trend, filters.at ?? [], now);
	const among = (at: typeof filters.at) => oneOf({ ...filters, at }, now);
	const { parts, ...counted } = yield* tallyOf(visits, {
		selection: among(filters.at),
		before: steps?.before ? among([steps.before]) : null,
		by: null,
		sum,
		trend: steps
	});
	return { ...counted, parts: parts.map((part) => ({ ...part, label: null })) };
});
```

`trendOf` makes the steps of a span in the zone of the person, and gives the days before it as `before`. `tallyOf` counts, adds up and fills the steps.
