# Another program

The tables are a copy that the server fills from the events, and the next save in the admin writes over a change that another program made there. The way in is the Api: a public site, a tablet or a nightly script reads and writes through it, with the same rules as the admin.

On this page, the website of the shop shows the products on sale and takes orders. It runs as a program of its own beside the server of the admin. All files are in `src`.

## Give it an Api of its own

`shop.ts` has the products, the orders and two Apis over the same records. `ShopApi` is for the admin. `SiteApi` names each call that the website gets, and a call that you add to the model later stays out of it.

```ts shop.ts
import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import * as Admin from 'pilaster';
import { Records } from './records.ts';
import { SignedIn } from './session.ts';

export const WEBSITE = { id: 'website', name: 'Website' };

const Product = Schema.Struct({
	id: Schema.String,
	name: Schema.String.check(Schema.isNonEmpty()),
	price: Schema.Number.check(Admin.isDecimal(2)).annotate({ title: 'Price in €' }),
	state: Admin.Choice({ draft: 'Draft', onSale: 'On sale', soldOut: 'Sold out' })
});
export class ProductRecord extends Records.Aggregate('Product', {
	schema: Product,
	right: SignedIn,
	sees: ({ id }) => (id === WEBSITE.id ? { state: 'onSale' } : {})
}) {}

const Order = Schema.Struct({
	id: Schema.String,
	productId: Schema.String.pipe(Admin.refersTo(() => ProductRecord.schema)),
	email: Admin.Email(),
	pieces: Schema.Int.check(Schema.isGreaterThan(0))
});
export class OrderRecord extends Records.Aggregate('Order', {
	schema: Order,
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
export class Orders extends Records.Resource('Orders', {
	from: OrderRecord,
	right: SignedIn,
	title: 'email'
}) {}

class ProductTouched extends Domain.Event('ProductTouched', {
	id: Schema.String,
	stream: Schema.String,
	version: Schema.Int
}) {}
export const PARTS = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'];
const partOf = (id: string) => String(id.charCodeAt(id.length - 1) % PARTS.length);
export class ProductFeed extends Domain.View('ProductFeed', {
	from: [ProductRecord],
	middleware: [SignedIn],
	key: Schema.String,
	keyOf: { Product: ({ source }) => partOf(source.id) },
	events: [ProductTouched],
	emit: {
		Product: (_, { source, envelope }) =>
			new ProductTouched({ id: source.id, stream: envelope.stream, version: envelope.seq })
	}
}) {}
export const ProductFeedLive = ProductFeed.toLayer(Effect.succeed(() => Effect.void));

export const resources = Records.all(Products, Orders);
export class Shop extends Domain.Model('Shop', {
	...resources,
	views: [...resources.views, ProductFeed]
}) {}
export class ShopApi extends Domain.Api('ShopApi', { model: Shop }) {}
export class SiteApi extends Domain.Api('SiteApi', {
	model: Shop,
	commands: ['CreateOrder'],
	queries: ['ProductPage', 'ProductDetails'],
	views: ['ProductFeed'],
	streams: []
}) {}
export class ShopAdmin extends Admin.Panel('ShopAdmin', {
	serves: ShopApi,
	resources: [Products, Orders]
}) {}
```

`main.ts` of the admin names the orders too: `connect(ShopApi).sources(Products, Orders)`.

`sees` hides each product that is not on sale from the website. To withhold a single field, such as the purchase price, [hide it](rights.md#which-fields-a-person-sees) by the person.

## Sign it in

The website sends a key in place of a session. `site.ts` compares the key, lets the program act as `WEBSITE`, and serves `SiteApi` under `/site`.

```ts site.ts
import { createHash, timingSafeEqual } from 'node:crypto';
import * as Config from 'effect/Config';
import * as Effect from 'effect/Effect';
import * as HttpRouter from 'effect/http/HttpRouter';
import * as Layer from 'effect/Layer';
import * as Redacted from 'effect/Redacted';
import { CurrentPerson, SessionEnded, SignedIn } from './session.ts';
import { SiteApi, WEBSITE } from './shop.ts';

const hashOf = (text: string) => createHash('sha256').update(text).digest();

export const WebsiteSignedInLive = Layer.effect(
	SignedIn,
	Effect.gen(function* () {
		const key = hashOf(Redacted.value(yield* Config.Redacted('WEBSITE_KEY')));
		return (effect, { headers }) =>
			timingSafeEqual(hashOf(headers['session'] ?? ''), key)
				? Effect.provideService(effect, CurrentPerson, WEBSITE)
				: new SessionEnded();
	})
);

export const Site = Layer.unwrap(
	Effect.map(SiteApi, ({ fetch }) => HttpRouter.add('*', '/site/*', fetch))
).pipe(Layer.provide(WebsiteSignedInLive));
```

`server.ts` changes in two places:

- `Site` stands beside the other routes: `Layer.mergeAll(OpenSession, CloseSession, Api, Site)`.
- The model gets the layer of the feed: `Shop.layer(Layer.merge(resources.layer, ProductFeedLive))`.

The key of the website opens nothing under `/api`, and the session of a person opens nothing under `/site`.

```sh
export WEBSITE_KEY=$(openssl rand -hex 32)
node src/server.ts
```

On [Docker Swarm](storage.md#in-postgres), the feed goes into `host.ts` and `Site` into `service.ts`. There, `const key = yield* Config.Redacted('WEBSITE_KEY')` reads the key of your terminal, and `WEBSITE_KEY: key` in `environment` gives it to the server.

The key belongs on the server of the website. A browser that gets it can read and write all that the website can. To change the key, start the server and the website with a new one.

On a tablet, a person can sign in as in the admin. `POST /api/sign-in` answers with a token, `withToken` sends it to `ShopApi`, and the history names this person.

## Read the records

The website imports `SiteApi` from `shop.ts` and calls it over HTTP, so TypeScript knows each input and each answer. `withToken` of the shop sends the key.

```ts site-client.ts
import * as Config from 'effect/Config';
import * as Effect from 'effect/Effect';
import * as FetchHttpClient from 'effect/http/FetchHttpClient';
import * as Layer from 'effect/Layer';
import * as Redacted from 'effect/Redacted';
import { withToken } from './session.ts';
import { SiteApi } from './shop.ts';

export const SiteClient = Layer.unwrap(
	Effect.gen(function* () {
		const url = yield* Config.String('SHOP_URL');
		const key = yield* Config.Redacted('WEBSITE_KEY');
		return SiteApi.layerClientHttp(`${url}/site`).pipe(
			Layer.provide(withToken(Effect.succeed(Redacted.value(key)))),
			Layer.provide(FetchHttpClient.layer)
		);
	})
);
```

`ProductPage` answers with at most 100 products and with `next`, where the following page begins. This reads all of them:

```ts catalog.ts
import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import * as Stream from 'effect/Stream';
import { SiteApi } from './shop.ts';

export const catalog = Stream.paginate(
	null as string | null,
	Effect.fn(function* (after) {
		const shop = yield* SiteApi.Client;
		const { entries, next } = yield* shop.ProductPage({
			search: '',
			filters: {},
			sort: { by: 'name', descending: false },
			take: 100,
			after
		});
		return [entries.map(({ record }) => record), Option.fromNullOr(next)] as const;
	})
);
```

10,000 products are 100 pages, one after the other. With the tables in a Postgres on the same machine, that took 1.0 to 1.4 seconds. Read the catalog once and keep it up to date with the [changes](#hear-of-a-change).

`ProductDetails` reads one product by its ID. Its answer has the history too, with the names of the people who changed the product. Pass on to a browser only the fields that the page shows.

## Write a record

`CreateOrder` is the command of the form in the admin, with the same checks. The history of the order says that Website made it.

```ts order.ts
import * as Effect from 'effect/Effect';
import { SiteApi } from './shop.ts';

export const order = Effect.fn(function* (
	cart: string,
	{ productId, email, pieces }: { productId: string; email: string; pieces: number }
) {
	const shop = yield* SiteApi.Client;
	return yield* shop.CreateOrder({ id: cart, productId, email, pieces }, { commandId: cart }).pipe(
		Effect.as('ordered' as const),
		Effect.catchTag('ReferenceRefused', () => Effect.succeed('not on sale' as const))
	);
});
```

- A cart has one random ID, and the order takes it. When an answer gets lost, the website sends the same call again. The same `commandId` counts once and gets the first answer.
- A product that is not on sale is refused with `ReferenceRefused`.
- A program that changes a record sends the `revision` that it read, as in `UpdateProduct({ id, revision, changes: { price: 15 } })`. When a person changed the price in between, the server refuses the call with `ChangedMeanwhile`. Read the record again and decide anew. A change of another field in between stays, and the price is saved beside it.
- The lists follow a change a moment later. To read your own change at once, pass the `commits` of the answer on: `ProductDetails({ id }, { atLeast: changed.commits })`.

A script with thousands of rows [imports them](import.md#import-from-a-script). Records that bring their own times and history come with [`bring`](moving.md).

## Hear of a change

`ProductFeed` of `shop.ts` has one entry for each change of a product, with its ID and its version and no values. The website reads the product again and gets what it may see of it. A product that left the sale is `null`, and an archived one has `archived: true`.

The last character of the ID puts each product into one of ten parts. Domain writes the entries of one part one after the other, and each write takes longer with every product in the part. With one part for all products, the lists fall behind too.

```ts website.ts
import * as NodeRuntime from '@effect/platform-node/NodeRuntime';
import * as Effect from 'effect/Effect';
import * as Schedule from 'effect/Schedule';
import * as Stream from 'effect/Stream';
import { catalog } from './catalog.ts';
import { PARTS, SiteApi } from './shop.ts';
import { SiteClient } from './site-client.ts';

const products = new Map<string, Stream.Success<typeof catalog>>();

const keepUp = Effect.gen(function* () {
	const shop = yield* SiteApi.Client;
	const parts = yield* Effect.forEach(PARTS, (part) =>
		Effect.map(shop.ProductFeed.list(part, { order: 'desc', take: 1 }), ({ entries }) =>
			shop.ProductFeed.events(part, { after: entries[0]?.envelope.seq ?? 0 })
		)
	);
	products.clear();
	yield* Stream.runForEach(catalog, (product) =>
		Effect.sync(() => products.set(product.id, product))
	);
	yield* Effect.logInfo(`${products.size} products`);
	yield* Stream.runForEach(Stream.mergeAll(parts, { concurrency: 'unbounded' }), (entry) =>
		Effect.gen(function* () {
			if (!('event' in entry)) return;
			const { id, stream, version } = entry.event;
			const found = yield* shop.ProductDetails({ id }, { atLeast: { stream, version } });
			if (found === null || found.record.archived) products.delete(id);
			else products.set(id, found.record);
			yield* Effect.logInfo(`${id} is ${products.get(id)?.name ?? 'gone'}`);
		})
	);
});

keepUp.pipe(
	Effect.tapError((error) => Effect.logWarning(error)),
	Effect.retry(Schedule.spaced('5 seconds')),
	Effect.provide(SiteClient),
	NodeRuntime.runMain
);
```

Start it with the key that the server has:

```sh
SHOP_URL=http://127.0.0.1:3000 node src/website.ts
```

- The website asks for the last entry of each part first and reads the catalog after it. A change during the reading comes as an entry.
- An entry comes for each product, also for a draft that the website may not see. The website learns its ID and that it changed.
- `atLeast` waits until the read has the change that the entry tells of.
- When the connection breaks, the website reads the catalog again after 5 seconds.
- A nightly script keeps the `seq` of the last entry it worked on in each part, and passes it as `after` the next night. `events` then starts with the older entries. After the last one comes an entry with a `cursor` and no `event`, and the script can stop there.

## A program without Effect

`toHttpApi` of Domain serves the calls that you name as plain JSON, with a description in OpenAPI.

```ts site-json.ts
import { toHttpApi } from '@alchemy.run/domain/Http';
import * as HttpServer from 'effect/http/HttpServer';
import * as HttpApi from 'effect/http-api/HttpApi';
import * as HttpApiBuilder from 'effect/http-api/HttpApiBuilder';
import * as Layer from 'effect/Layer';
import { SiteApi } from './shop.ts';
import { WebsiteSignedInLive } from './site.ts';

const Calls = toHttpApi(SiteApi, {
	expose: ['ProductPage', 'ProductDetails', 'CreateOrder', 'ProductFeed.list', 'ProductFeed.events']
});
const Plain = HttpApi.make('Plain').add(Calls.group).prefix('/site-json');

export const PlainSite = HttpApiBuilder.layer(Plain, {
	openapiPath: '/site-json/openapi.json'
}).pipe(
	Layer.provide(Calls.layerFor(Plain)),
	Layer.provide([WebsiteSignedInLive, HttpServer.layerServices])
);
```

`PlainSite` stands beside `Site` in `server.ts` or `service.ts`.

A script in any language sends the key in the same header:

```sh
curl http://127.0.0.1:3000/site-json/ProductPage -X QUERY -H "session: $WEBSITE_KEY" \
  --json '{"input":{"search":"","filters":{},"sort":{"by":"name","descending":false},"take":100,"after":null}}'
curl http://127.0.0.1:3000/site-json/CreateOrder -H "session: $WEBSITE_KEY" \
  --json '{"commandId":"cart-1","input":{"id":"cart-1","productId":"mug","email":"a@example.com","pieces":2}}'
curl -N "http://127.0.0.1:3000/site-json/ProductFeed/0/events?after=0" -H "session: $WEBSITE_KEY"
```

- A query has the HTTP method `QUERY`, because its input is in the body.
- A refused call answers with the status 422 and the name of the reason, such as `{"_tag":"ReferenceRefused",…}`.
- The last call stays open and sends each change in the part `0` as a [server-sent event](https://developer.mozilla.org/en-US/docs/Web/API/Server-sent_events). The other nine parts need a call each.
- Whoever reaches `/site-json/openapi.json` reads the names and the inputs of the calls without a key.

## What is missing

- The admin has no page for keys. You make a key by hand, and each further program needs a path and a layer like `WebsiteSignedInLive`.
- No call reads all records at once. `catalog` reads a page after the other.
- The server calls no address of yours on a change. Let the program listen, or write a [policy](https://alchemy.run/domain/policy) that sends the call, as [this one](notices.md#send-one) sends a notice. Give its `toLayer` a `retry`, such as `{ retry: Schedule.spaced('2 seconds') }`. Without it, `node src/server.ts` drops a call that failed.
