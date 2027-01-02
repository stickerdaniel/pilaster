<picture>
	<source media="(prefers-color-scheme: dark)" srcset=".github/pictures/sign-dark.svg">
	<img alt="" width="64" height="64" src=".github/pictures/sign-light.svg">
</picture>

# Pilaster

The admin panel for Effect. Describe a resource once, get tables, forms, actions and metrics.

<picture>
	<source media="(prefers-color-scheme: dark)" srcset=".github/pictures/dashboard-dark.png">
	<img alt="A dashboard with the income and its goal, the new orders, the average order, the income of each day and the orders of each product" src=".github/pictures/dashboard-light.png">
</picture>

## One resource

`src/shop.ts` describes one resource for a shop with one Effect `Schema`. The form, the list, the page and the server check their values with it.

```ts src/shop.ts
import * as Domain from '@alchemy.run/domain';
import * as Schema from 'effect/Schema';
import * as Admin from 'pilaster';
import { Records } from './records.ts';
import { SignedIn } from './session.ts';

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
```

A person in front of the screen gets this from `Products`:

- A list of `name`, `price` and `state` with pages of 25, 50 or 100 rows, or all rows on one page.
- Search on `name`, a filter on `state` and sorts on `name` and `price`.
- A form to create and edit a product.
- A page for each product with its fields and its history.
- An archive action with an undo, and a list of the archived products.

The pictures here show [`examples/sales`](examples/sales), a larger shop made with the same parts. It has orders, customers, products, coupons, a dashboard, a lens, and a "Ship order" action.

<picture>
	<source media="(prefers-color-scheme: dark)" srcset=".github/pictures/list-dark.png">
	<img alt="A list of orders with a search, two filters, all orders but three chosen, and badges for the payment and the shipping" src=".github/pictures/list-light.png">
</picture>

`Admin.Metric` and `Admin.Dashboard` put counts, sums, averages and trends of your lists on a dashboard. Each card links to the list with those records. An open page gets new counts within about five seconds.

The page of a product has its fields, who changed what, and its orders.

<picture>
	<source media="(prefers-color-scheme: dark)" srcset=".github/pictures/record-dark.png">
	<img alt="The page of a desk lamp with its fields and its description, its income of each day, and the history of its price and its stock" src=".github/pictures/record-light.png">
</picture>

## Start

Pilaster is in development. npm gets it with version 0.1. Until then, build it from a clone with [Bun](https://bun.sh) 1.5 and [Node](https://nodejs.org) 24, and run the shop in [`examples/shop`](examples/shop):

```sh
git clone https://github.com/stickerdaniel/pilaster
cd pilaster && bun install && bun run package
cd examples/shop && bun install
node src/server.ts
```

Start `bunx vite` in the same folder of a second terminal, open the address that it prints, and sign in as `ada@example.com` with the password `lovelace`. `examples/shop` keeps its products in memory, so the list starts empty. [`examples/sales`](examples/sales) runs the same way with the same account and starts with 402 orders in memory, so the lists start full.

A project of your own takes the package from the clone too. Install it with `bun add <path of the clone>/release/dist/pilaster-0.0.0.tgz` in place of `bun add pilaster`.

If you change Pilaster, `bun run screens` will take a picture of every screen of the demo in `apps/demo` and write one page with all of them. `bun run test:properties` will walk through the demo in `apps/public-demo` at random.

With version 0.1, you install `pilaster` with [Effect](https://effect.website) 4 and [Alchemy Domain](https://www.npmjs.com/package/@alchemy.run/domain):

```sh
bun add pilaster effect@4.2.3 @alchemy.run/domain@2.0.0-beta.88 @effect/platform-node@4.2.3
bun add --dev vite@8.4.4 tailwindcss@4.3.5 @tailwindcss/vite@4.3.5 typescript@6.0.3 @types/node@26.6.12
```

[Getting started](docs/getting-started.md) adds the session, the server and the browser entry.

## Docs

- [Resources](docs/resources.md): lists, pages, forms, relations and views
- [Lenses](docs/lenses.md): a second list of the same records for one task
- [Calendars](docs/calendars.md): the records of a resource in a day, a week or a month
- [Fields](docs/fields.md): schemas, annotations, languages and field types of your own
- [Actions](docs/actions.md): commands of your own, rules and one-time answers
- [Import a file](docs/import.md): the rows of a CSV file, checked and corrected on a page
- [Bring the old data over](docs/moving.md): a script that moves an existing database, with its IDs, times, links and files
- [Dashboards](docs/dashboards.md): counts, sums, trends, goals and splits over your lists
- [Pages of your own](docs/pages.md): a page beside your lists, drawn by you
- [Notices](docs/notices.md): one sentence to a person, or to everybody with a right
- [Rights](docs/rights.md): roles, record filters and hidden or read-only fields
- [Storage](docs/storage.md): Postgres in place of memory and schema changes
- [Files](docs/files.md): a field for a file, with a bucket or a folder of your own
- [Another program](docs/another-program.md): a website, a tablet or a script that uses the same records

## Not for you yet

Skip Pilaster if your app does not use Effect 4 and Alchemy Domain. Skip it if your team needs an admin in another language than English. The versions of Effect and Domain are fixed while Domain is in beta. [Limits](docs/limits.md) lists the rest and what to do instead.
