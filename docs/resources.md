# Resources

A resource is one kind of record in the admin, such as the products of the shop. You describe it once with `Records.Resource`, and a person gets:

- a list with columns, a search, filters, sorts and pages of 25, 50 or 100 rows
- a form to create a record and to edit it
- a page for each record, with its fields and its history
- an action to archive a record, and a filter that shows the archived ones

## Options

`from`, `right` and `title` are required.

| Option             | What it sets                                                 | Without it                                   |
| ------------------ | ------------------------------------------------------------ | -------------------------------------------- |
| `from`             | the aggregate with the schema                                |                                              |
| `right`            | the right to read the list and the page                      |                                              |
| `title`            | the field that names a record in links, headings and choices |                                              |
| `search`           | the fields that the search reads                             | the list has no search                       |
| `filters`          | the fields with a filter: a choice, yes or no, or a time     | the list has the filter for archived records |
| `sorts`            | the columns that sort the list, the first one at the start   | the list has the order of the `id`           |
| `list`             | the columns of the list                                      | every field but the `id`                     |
| `detail`           | the rows of the page                                         | every field, and the `id` at the end         |
| `sections`         | groups of fields on the page and in the form                 | one group                                    |
| `widths`           | the width of a column in pixels                              | the width of its field type                  |
| `noun`             | the words for one record and for many                        | made from the name of the resource           |
| `group`            | a heading in the menu above the resource                     | no heading                                   |
| `inMenu`           | `false` takes the list out of the menu                       | in the menu                                  |
| `links`            | links on the page, in the menu of a row and above the list   | none                                         |
| `lists`            | the lists of other resources on the page                     | none                                         |
| `create`, `update` | an [action](actions.md) of your own in place of the form     | the forms made from the schema               |
| `actions`          | [actions](actions.md) of your own                            | archive alone                                |
| `version`          | a number to raise after a [change of the schema](storage.md) | 0                                            |

Each record also has `archived`, yes or no, and `revision`, a number that grows with each change.

## Refer to another record

`Admin.refersTo` turns an `id` into a relation. A person chooses the product by its name in the form, and the list has the name as a link. This is `orders.ts`:

```ts orders.ts
import * as Schema from 'effect/Schema';
import * as Admin from 'pilaster';
import { Records } from './records.ts';
import { SignedIn } from './session.ts';
import { ProductRecord } from './shop.ts';

const Order = Schema.Struct({
	id: Schema.String,
	productId: Schema.String.pipe(Admin.refersTo(() => ProductRecord.schema)),
	pieces: Schema.Int.check(Schema.isGreaterThan(0)),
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
	filters: ['paid'],
	sorts: ['pieces']
}) {}
```

`lists` shows the other side. With it, the page of a product has a list of its orders, with a button for a new order of this product. This is `products.ts`, and `ProductRecord` stays in `shop.ts`:

```ts products.ts
import { Orders } from './orders.ts';
import { Records } from './records.ts';
import { SignedIn } from './session.ts';
import { ProductRecord } from './shop.ts';

export class Products extends Records.Resource('Products', {
	from: ProductRecord,
	right: SignedIn,
	title: 'name',
	lists: [{ of: () => Orders, through: 'productId' }]
}) {}
```

Each resource needs a place in the model and in the panel. This is `panel.ts`:

```ts panel.ts
import * as Domain from '@alchemy.run/domain';
import * as Admin from 'pilaster';
import { Orders } from './orders.ts';
import { Products } from './products.ts';
import { Records } from './records.ts';

export const resources = Records.all(Products, Orders);
export class Shop extends Domain.Model('Shop', resources) {}
export class ShopApi extends Domain.Api('ShopApi', { model: Shop }) {}
export class ShopAdmin extends Admin.Panel('ShopAdmin', {
	serves: ShopApi,
	resources: [Products, Orders]
}) {}
```

## Group the fields

A section has a title and its fields. With `when`, its fields are in use only while the record has one of the values. For any other value, the form closes these inputs and shows the text in `otherwise`, and the page folds the values away. A form with such a section, or with two sections, fills a page. With `shape` set to `panel` or `dialog`, the form shows the sections that have a `when`, and the condition works there too.

```ts events.ts
import * as Schema from 'effect/Schema';
import * as Admin from 'pilaster';
import { Records } from './records.ts';
import { SignedIn } from './session.ts';

const Event = Schema.Struct({
	id: Schema.String,
	name: Schema.String.check(Schema.isNonEmpty()),
	day: Schema.String.annotate({ admin: { kind: 'date' } }),
	tickets: Admin.Choice({ free: 'Free', sold: 'For sale' }),
	price: Schema.NullOr(Schema.Int),
	seats: Schema.NullOr(Schema.Int)
});

export class EventRecord extends Records.Aggregate('Event', {
	schema: Event,
	right: SignedIn
}) {}

export class Events extends Records.Resource('Events', {
	from: EventRecord,
	right: SignedIn,
	title: 'name',
	list: ['name', 'day', 'tickets'],
	sorts: ['day', 'name'],
	sections: {
		Sale: {
			fields: ['price', 'seats'],
			when: { tickets: ['sold'] },
			otherwise: 'The event is free.'
		}
	},
	links: [
		{ title: 'Event on the website', href: ({ id }) => `https://shop.example/events/${id}` },
		{ title: 'Website', href: 'https://shop.example/events' }
	]
}) {}
```

A link with a function stands on each record, and one with a fixed address above the list. An address starts with `https:`, `http:`, `mailto:` or a slash.

## Check several fields together

A check on the schema compares fields with each other. A person reads its text at the fields it names before the form is sent, and the server checks the same rule.

```ts rentals.ts
import * as Schema from 'effect/Schema';
import { Records } from './records.ts';
import { SignedIn } from './session.ts';

const Rental = Schema.Struct({
	id: Schema.String,
	shortest: Schema.Int,
	longest: Schema.Int
}).check(
	Schema.makeFilter(
		({ shortest, longest }) =>
			shortest <= longest ||
			(['shortest', 'longest'] as const).map((field) => ({
				path: [field],
				issue: 'The shortest rental cannot be longer than the longest one.'
			}))
	)
);

export class RentalRecord extends Records.Aggregate('Rental', {
	schema: Rental,
	right: SignedIn
}) {}
```

## Change a cell or a page

`views` of `pagesOf` replaces parts of a resource with your own components: `icon` for the menu, `cells` for single fields, `list` and `record` for whole pages.

```ts views.ts
import { DoorOpenIcon } from 'pilaster/shadcn';
import type { ViewsOf } from 'pilaster/ui';
import type { ShopAdmin } from './panel.ts';

export const views: ViewsOf<typeof ShopAdmin> = {
	Products: {
		icon: DoorOpenIcon,
		cells: {
			price: (h, { value }) =>
				h.strong.class('tabular-nums').children(value === 0 ? 'Free' : `${value} €`)
		}
	}
};
```

`h` makes HTML, as in `effect/ui/html`: a tag, then `class`, `attrs` and `children`. The classes of Tailwind work. A cell gets the `value`, the whole `record`, the `label` of a related record and the time in `now`. `pilaster/shadcn` has the parts of the admin for your own components, such as `Button`, `Input`, `Field` and the icons.
