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

export class LongUnpaid extends Records.Lens('LongUnpaid', {
	from: OrderRecord,
	help: 'The oldest order stands first.',
	where: () => ({ paid: false }),
	sort: { by: 'at' }
}) {}

export class Orders extends Records.Resource('Orders', {
	from: OrderRecord,
	right: SignedIn,
	title: 'productId',
	filters: ['paid', 'at', 'pieces'],
	sorts: ['at'],
	lenses: [LongUnpaid]
}) {}
```

The metrics and their dashboard are in `sales.ts`:

```ts sales.ts
import * as Admin from 'pilaster';
import { LongUnpaid, Orders } from './orders.ts';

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
	lists: [LongUnpaid],
	startsWith: 'last 30 days'
}) {}
```

The panel names the dashboard. This is `panel.ts`:

```ts panel.ts
import * as Domain from '@alchemy.run/domain';
import * as Admin from 'pilaster';
import { Orders } from './orders.ts';
import { Records } from './records.ts';
import { Income, Ordered, PerDay, Sales, ToPay } from './sales.ts';
import { Products } from './shop.ts';

export const resources = Records.all(Products, Orders);
export class Shop extends Domain.Model('Shop', resources) {}
export class ShopApi extends Domain.Api('ShopApi', { model: Shop }) {}
export class ShopAdmin extends Admin.Panel('ShopAdmin', {
	serves: ShopApi,
	resources: [Products, Orders],
	dashboards: [Sales],
	cards: [
		{ inRowsOf: Products, through: 'productId', metrics: [ToPay, Ordered] },
		{ besideListOf: Orders, metrics: [PerDay, Income] },
		{ onRecordsOf: Products, through: 'productId', metrics: [PerDay] }
	]
}) {}
```

## Options of a metric

`of` is required.

| Option     | What it sets                                                                                                                        | Without it                       |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- |
| `of`       | the resource with the records                                                                                                       |                                  |
| `title`    | the heading of the card                                                                                                             | made from the name of the metric |
| `help`     | a sentence behind the button next to the heading                                                                                    | no button                        |
| `helpLink` | a `title` and an `href` below that sentence, such as a page that explains the number                                                | no link                          |
| `filters`  | a list of [values](resources.md#filter-a-list) for each filter that the metric needs                                                | all records                      |
| `period`   | the time that falls into the period, one of the `filters`                                                                           | the count of now                 |
| `better`   | `'more'` or `'less'`, the direction with the green number                                                                           | a change without a color         |
| `by`       | a choice, yes or no, or a relation that splits the number in parts                                                                  | one number                       |
| `sum`      | a number of the record that the card adds up                                                                                        | the count of the records         |
| `average`  | a number of the record whose average the card shows                                                                                 | the count of the records         |
| `last`     | a number of the record whose newest value the card shows, by the time in `period`                                                   | the count of the records         |
| `trend`    | `true` draws the `period` as a chart with one bar per step. The name of a time draws [each reading](#draw-each-reading-of-a-record) | the number alone                 |
| `goal`     | a number above 0, for the bar that shows how far the number is                                                                      | no bar                           |

A metric has one of `sum`, `average` and `last`, and one of `by`, `trend` and `goal`. The TypeScript types refuse the rest.

A [filter with a condition of your own](resources.md#a-filter-with-a-condition-of-your-own) stands in `filters` by its name, such as `{ Return: ['overdue'] }`. The card is absent for a person without this filter.

## Add up a field

- `sum`, `average` and `last` take any field with a number, except a time. A record without a value counts for none of them.
- `last` is for a counter or a price, where the newest value replaces the one before. Of two records with the same time, the one with the greater id is the newest.
- `Admin.Money` gives the number its currency and its decimals, in the language of the page.
- The average of one record is the value of this record. Close a field with a [rule for `hidden`](rights.md) when a person may not know it. The server then refuses the sum, the average and the last value to this person, and the dashboard leaves the card out.

## Draw a trend

The number of the card is the sum of its bars, the average over all of its records, or the last value. The steps follow from the period:

| Period                     | One bar is                                                     | An example                           |
| -------------------------- | -------------------------------------------------------------- | ------------------------------------ |
| the last 7 days or 30 days | a day                                                          | 30 bars                              |
| the last 90 days           | seven days                                                     | 13 bars, the last one ends today     |
| the last 12 months         | a month                                                        | the first month is cut               |
| `today` and the like       | a day, seven days from the 32nd day on, a month from the 183rd | `this month` on the 11th has 11 bars |

- A day begins at midnight where the person is.
- A step without records is a zero in a count or a sum, and a gap in an average or a last value.
- A finger, a pointer or an arrow key on a bar shows its days and its value. The chart is one stop for Tab.

A trend ends where its period ends, so the bar of today has the records up to this moment. On a dashboard it begins at a midnight. At 14:00, "last 30 days" without a trend begins 30 days ago at 14:00, and with a trend at the midnight after that. An order from 15:00 of that day is in the first number and not in the second.

Each card leads to the list with as many records as it counted. The list behind a trend over the last 30 days has the filter "today and the 29 days before", so a link that a person shares moves on with the days. The days that it is compared with end at this time of day too.

A trend needs a time of the record in `filters`, and `filterAs` leaves this filter as it is.

## Show numbers in each row

`cards` of the panel puts a metric in the rows of a list. In `panel.ts` above, the list of products has two columns behind the title: "Orders to pay" with a number, and "New orders, last 7 days" with seven bars and their sum.

| Option     | What it sets                                                  |
| ---------- | ------------------------------------------------------------- |
| `inRowsOf` | the resource whose rows get the columns                       |
| `through`  | the field of the counted record with one reference to the row |
| `metrics`  | the metrics, one column each, that count or have `sum`        |
| `as`       | `'boolean'` for yes or no in place of the number              |

- A metric without a `period` shows its number, or its sum with the look of the field. The `filters` of the metric decide which records count, as on a dashboard. An archived record counts when they name `archived`.
- `{ inRowsOf: Products, through: 'productId', metrics: [ToPay], as: 'boolean' }` says "Yes" for a product with an order to pay, and "No" for any other. It takes metrics that count without a `period`. To show a number and a yes or no in one list, write two entries. With one metric in both, the head of the second column ends in "yes or no", such as "Orders to pay, yes or no".
- A metric with a `period` shows the last seven days. A bar is 24 hours, and the last bar ends now. The sum is the number of records that the list of orders shows for this product with the filter "last 7 days". Each row has a scale of its own. A small gray dash is a day with zero.
- A metric with `average`, `last` or `by` is refused by TypeScript and stops the start, and the error names the metric.
- The numbers arrive after the rows, and an open list has new ones within about a minute. A failed answer leaves the rows as they are, and the head of the column has the button "Try again".
- A person sees the column with both rights of the counted resource, unless a [rule for `hidden`](rights.md) can close the field of `through` or another field that the metric reads. Records outside the sight of the person are in no number, so a row with only such records shows zero. When a right ends while the list is open, the column goes away with the next answer.
- A list sorts by the fields of its own records, so the head of this column has no arrows. An order by the number would count for every row of the list, each time a page opens.
- The [export](resources.md#export-a-list) has the numbers without a `period`.
- A person hides and shows the column with the button ["Columns"](resources.md#columns-and-page-size). A hidden column asks the server for nothing.
- A list within a record and a [lens](lenses.md) have the columns too.

## Show numbers beside a list

An entry of `cards` with `besideListOf` puts cards beside the list that they count. In `panel.ts` above, the list of orders has the cards "Orders over time" and "Income".

| Option         | What it sets                                         | Without it     |
| -------------- | ---------------------------------------------------- | -------------- |
| `besideListOf` | the resource with the list                           |                |
| `metrics`      | the metrics of this resource, one card each          |                |
| `startsWith`   | the period while the list has no filter by this time | `last 30 days` |

A card counts the records of the list under its search and its filters. The filter by the `period` of the metric decides the days:

| This filter in the list                                                         | The card counts                                                            |
| ------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| none                                                                            | the days of `startsWith`, and its name says them. A click sets this filter |
| "last 30 days", "today and the 29 days before", or days with a first and a last | the records of the list, with the change against as many days before       |
| any other, such as "past"                                                       | the records of the list, as a number without bars and without a change     |

- The `filters` of a metric hold in its card as well. Where the list has another value, the card has a link that sets them.
- "Last 30 days" in the list begins 30 days ago at this time of day, so a trend has 31 bars and the first one is a part of a day.
- The column stands beside the table from a width of 1,100 px. The button "Numbers" closes and opens it, and the page keeps this for the person in this browser. On a narrow page the button opens the cards from the bottom.
- The rows arrive without waiting for a card. Closed numbers ask the server for nothing.
- A [lens](lenses.md) shows each card whose `period` and `filters` are among its own `filters`. To get a card beside a lens, add these fields to `filters` of the lens.
- A metric of another resource or with `by` stops the start, and the error names the metric.

## Show numbers on a record

An entry with `onRecordsOf` puts cards on each record, between its actions and its history. In `panel.ts` above, a product has the card "Orders over time" with its own orders.

| Option        | What it sets                                       | Without it     |
| ------------- | -------------------------------------------------- | -------------- |
| `onRecordsOf` | the resource whose records get the cards           |                |
| `through`     | the field of the counted record with the reference |                |
| `metrics`     | the metrics, one card each                         |                |
| `startsWith`  | the period of the cards                            | `last 30 days` |

The link of a card opens the list with the records that it counted. A person sees a card, on a record or beside a list, with both rights of the counted resource, unless a [rule for `hidden`](rights.md) can close a field that it reads.

### Draw each reading of a record

`last: 'count'` with `trend: 'readAt'` and no `period` draws one bar for each reading of a meter, at most the newest 200, whatever period a person chooses. `readAt` is a time in the `filters` of the resource. A finger, a pointer or an arrow key on a bar shows the day, the time and the value. Only a card with `onRecordsOf` takes such a metric, and the start stops for any other place.

## Colors of a status

The parts of a choice with [`variants`](fields.md) have the color of their badge in the list, and their name stands next to the bar.

## Show the first records of a lens

`lists` takes [lenses](lenses.md), such as `LongUnpaid` above. Each one has a card with its number and its first five records. A record opens with one click, and "Show all 7" opens the lens. On the right stands the field of `sort`.

- The card has the records that the person sees in the lens. A person for whom the [lens is absent](lenses.md#who-sees-a-lens) has the dashboard without the card.
- An open card has new records within 15 seconds.
- The lens belongs to a resource of the panel. The start refuses any other.

## Options of a dashboard

| Option       | What it sets                                                | Without it                                       |
| ------------ | ----------------------------------------------------------- | ------------------------------------------------ |
| `metrics`    | the cards in their order                                    |                                                  |
| `lists`      | the [lenses](#show-the-first-records-of-a-lens) with a card | no list                                          |
| `title`      | the heading and the entry in the menu                       | made from the name of the dashboard              |
| `periods`    | the [periods](#periods) to choose from                      | the last 7, 30 or 90 days and the last 12 months |
| `startsWith` | the period at the start                                     | the first one of `periods`                       |

## Periods

`periods` and `startsWith` take these words:

| Period                                        | Begins                                         | Is compared with                             |
| --------------------------------------------- | ---------------------------------------------- | -------------------------------------------- |
| `last 7 days`, `last 30 days`, `last 90 days` | so many days ago at this time of day           | as many days before                          |
| `last 12 months`                              | 365 days ago at this time of day               | the 365 days before                          |
| `today`                                       | at midnight                                    | yesterday up to this time of day             |
| `yesterday`                                   | at midnight of yesterday, and ends at the next | the whole day before it                      |
| `this week`                                   | on Monday                                      | the week before, up to this weekday and time |
| `this month`, `this quarter`, `this year`     | on the first day                               | the one before, up to the same day and time  |

- Midnight is the one where the person is.
- A day that the month before lacks stands for its end. On 31 March, `this month` is compared with the whole of February.
- A field with values of its own in `filterAs` takes the words with `last` alone. The start stops when a dashboard or a card offers another one for it.

For a tally of your own, `agoOf(filters.at ?? [], now)` gives the milliseconds to the same point of the period before. `oneOf(filters, now - ago)` then selects its records.

## What a person sees

- The first dashboard is the first page after the sign-in.
- A card needs both rights of its resource. A person without them has the dashboard without this card, and a person without any card has their first list as the first page.
- A card with a period also has the number of the days before, and the change in percent. Each period ends now, or before now, so an order with a later time is in no period.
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

For the rows of a list, the query takes `each: Schema.optionalKey(Admin.ForEach)` and answers with `Admin.TallyWithEach`. `eachOf` counts for each row, and gives seven days when `each` names their time in `by`. The filters of the question hold these days then. For a column with one number, `each.by` is missing, so a query of your own that reads it handles both. `each.isWhole` is `true` when the numbers go into a file, and a query that cannot count all records then fails with `ListFilling` of `pilaster/domain`. This is `visits-of-rows.ts`:

```ts visits-of-rows.ts
import * as Domain from '@alchemy.run/domain';
import * as Clock from 'effect/Clock';
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import * as Admin from 'pilaster';
import { eachOf, oneOf, type Table } from 'pilaster/domain';

const RoomVisit = Schema.Struct({
	id: Schema.String,
	roomId: Schema.String,
	at: Schema.Int.annotate({ admin: { kind: 'dateTime' } })
});

export class RoomVisitTally extends Domain.Query('RoomVisitTally', {
	input: {
		search: Schema.String,
		filters: Schema.Struct({ at: Schema.optionalKey(Admin.filterOf(RoomVisit.fields.at)) }),
		by: Schema.Null,
		each: Admin.ForEach
	},
	success: Admin.TallyWithEach
}) {}

export const tallyOfRows = Effect.fn(function* (
	visits: Table<typeof RoomVisit.Type>,
	{ filters, each }: (typeof RoomVisitTally)['~input']
) {
	const now = yield* Clock.currentTimeMillis;
	return yield* eachOf(visits, { selection: oneOf(filters, now), each, now });
});
```

Put what the person may see into the `selection`, as for a list. `eachOf` answers for every row of the question, with zeros where the selection has no record.

`trendOf` makes the steps of a span in the zone of the person, and gives the days before it as `before`. `tallyOf` counts, adds up and fills the steps.
