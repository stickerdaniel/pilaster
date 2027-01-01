# Getting started

This page follows a small shop from an empty folder to its admin. The whole project is in [`examples/shop`](../examples/shop).

A person signs in, and then lists, searches, creates, edits and archives products. Each product has a page with its history.

## Install

You need [Effect](https://effect.website) and [Alchemy Domain](https://www.npmjs.com/package/@alchemy.run/domain). Domain keeps each change of a record as an event. The admin reads its lists and its histories from these events.

```sh
bun add pilaster effect@4.2.1 @alchemy.run/domain@2.0.0-beta.88 @effect/platform-node@4.2.1
bun add --dev vite@8.4.4 tailwindcss@4.3.5 @tailwindcss/vite@4.3.5 typescript@6.0.3 @types/node@26.6.12
```

Set `"type": "module"` in `package.json`, and copy `index.html`, `vite.config.ts` and `tsconfig.json` from the example. The code on this page leaves out the imports and some small declarations. The example has them.

`index.html` also has a short script. It gives the page the light or dark colors of the device before your app arrives. When the browser gets no script of your app, it shows a sentence with a button that loads the page again. Change the words and the look of the sentence there.

A page with a [Content Security Policy](https://developer.mozilla.org/docs/Web/HTTP/Guides/CSP) has to allow this script and the style attributes, which give a menu its place and a column its width. Send this policy with the page that `bunx vite build` makes:

```http
Content-Security-Policy: default-src 'self'; script-src 'self' 'sha256-zwgsnUyVsFfP/5/0hoWokQZwKDO4PKdBuEAz0Wg/a5w='; style-src 'self'; style-src-attr 'unsafe-inline'; img-src 'self' blob: data:
```

The hash belongs to the script. After a change to the script, Chrome and Firefox name the new hash in their console. A bucket for [files](files.md#a-bucket) needs its origin in `connect-src`, `frame-src` and `img-src`, each beside `'self'`.

## Say who asks

`src/session.ts` has a class for the person of a request and one for the session. The server and the browser both use them.

```ts src/session.ts
export class CurrentPerson extends Domain.RequestContext<CurrentPerson>()(
	'CurrentPerson',
	Person
) {}

export class SessionEnded extends Schema.TaggedError<SessionEnded>()('SessionEnded', {}) {}

export class SignedIn extends RpcMiddleware.Service<SignedIn, { provides: CurrentPerson }>()(
	'SignedIn',
	{ error: SessionEnded, requiredForClient: true }
) {}
```

`src/records.ts` joins them to the records. `holds` answers whether a person has a right. Here everybody who is signed in has every right, and [Rights](rights.md) has the other cases.

```ts src/records.ts
export const holds = () => () => true;
export const Records = recordsOf({ session: SignedIn, person: CurrentPerson, holds });
```

## Describe a product

`src/shop.ts` has one schema for the product. The form, the list, the page and the server check their values with it.

```ts src/shop.ts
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
```

An aggregate is the word of Domain for one record with its rules. `Records.Aggregate` gives the product its commands to create, update and archive, and their events. `Records.Resource` says how a person finds one. Write the schema before the class, as above: inside the class line, TypeScript needs about twice the memory for this record.

```ts src/shop.ts
export class Products extends Records.Resource('Products', {
	from: ProductRecord,
	right: SignedIn,
	title: 'name',
	search: ['name'],
	filters: ['state'],
	sorts: ['name', 'price']
}) {}
```

The last lines put the resources into a model, an API and a panel. One call of `Records.all` takes all resources, and its whole result goes into the model.

```ts src/shop.ts
export const resources = Records.all(Products);
export class Shop extends Domain.Model('Shop', resources) {}
export class ShopApi extends Domain.Api('ShopApi', { model: Shop }) {}
export class ShopAdmin extends Admin.Panel('ShopAdmin', {
	serves: ShopApi,
	resources: [Products]
}) {}
```

## Serve it

`src/sign-in.ts` opens a session for an email and a password, closes it when the person signs out, and finds the person of each request by the token of that session.

```ts src/sign-in.ts
export const SignedInLive = Layer.succeed(SignedIn, (effect, { headers }) => {
	const person = PEOPLE.find(({ id }) => id === sessions.get(headers['session'] ?? ''));
	return person ? Effect.provideService(effect, CurrentPerson, person) : new SessionEnded();
});
```

`src/server.ts` serves the records. They live in memory and are gone after a restart. To keep them, you [deploy the shop](storage.md#in-postgres) with Alchemy to Docker Swarm and Postgres. `resources.guards` checks the records that an archived one refers to, before a person [restores](actions.md#restore-an-archived-record) it.

```ts src/server.ts
const ShopLive = resources.guards.pipe(
	Layer.provideMerge(Shop.layer(resources.layer)),
	Layer.provide([Domain.InMemory, RecordStore.layerMemory]),
	Layer.provideMerge(SignedInLive)
);
```

## Open it in the browser

`src/main.ts` makes the pages from the panel.

```ts src/main.ts
const pages = pagesOf(ShopAdmin, {
	title: 'Shop',
	fieldTypes,
	sources: connect(ShopApi).sources(Products).pipe(Layer.provide(ShopClient)),
	person: (id) => PEOPLE.find((person) => person.id === id) ?? { id, name: id },
	holds,
	account: ({ name }) => ({ name, detail: 'Shop' })
});
```

`person` finds the person behind an id, for the one who signed in and for each one in a history. Give a name for an id that you no longer know, too. A person with a [role](rights.md#rights-by-role) needs one there as well.

`emailSignIn` is a ready form. You give it one function from an email and a password to a person and a token.

```ts src/main.ts
const signIn = emailSignIn(({ email, password }) =>
	HttpClient.post(`${API}/sign-in`, {
		body: HttpBody.jsonUnsafe({ email, password: Redacted.value(password) })
	}).pipe(
		Effect.flatMap(
			HttpClientResponse.matchStatus({
				200: HttpClientResponse.schemaBodyJson(Session),
				401: () => Effect.fail(new SignInRefused({})),
				orElse: ({ status }) => Effect.fail(new Error(`The sign-in answered ${status}`))
			})
		)
	)
);
```

`mountAdmin` opens the admin in an element of your page. When the server answers with the error in `ended`, the person signs in again over the open page and keeps what they typed. `signOut` gets the token of a person who signs out, so that your server can end the session. When it fails, the admin asks twice more, and then logs a warning.

```ts src/main.ts
const signOut = (session: string) =>
	HttpClient.post(`${API}/sign-out`, { headers: { session } }).pipe(
		Effect.flatMap(HttpClientResponse.filterStatusOk)
	);

mountAdmin(pages, {
	root: document.getElementById('app') ?? document.body,
	signIn,
	signOut,
	ended: SessionEnded
}).pipe(Layer.launch, Effect.runFork);
```

The styles are one import beside Tailwind.

```css
@import 'tailwindcss';
@import 'pilaster/ui/theme.css';
```

Buttons and chosen things are porphyry. For a color of your own, set it below the import, once for light and once for dark, each with the color of the text on it.

```css
:root {
	--primary: #1e40af;
	--primary-foreground: #ffffff;
}
.dark {
	--primary: #2563eb;
	--primary-foreground: #ffffff;
}
```

The line around the focus follows it.

## Run it

```sh
node src/server.ts
bunx vite
```

Open the address that Vite prints, and sign in as `ada@example.com` with the password `lovelace`.

`Ctrl C` ends the server after 2 seconds at most, also while a page is open. A download that still runs then breaks off. `gracefulShutdownTimeout` in `src/server.ts` sets the time.

A mistake in a declaration stops the server and the page of `bunx vite` at the start, and a sentence names it. The page that `bunx vite build` makes leaves out the checks that the server makes. So open the page with `bunx vite` once after a change to a resource, an action, a metric or a panel that the server does not import.

## Go on

- [Resources](resources.md): lists, pages, forms and relations
- [Lenses](lenses.md): a second list of the same records for one task
- [Calendars](calendars.md): the records in a day, a week or a month
- [Dashboards](dashboards.md): numbers over the lists
- [Pages of your own](pages.md): a page beside the lists
- [Fields](fields.md): which schema gives which input
- [Actions](actions.md): commands of your own
- [Import a file](import.md): the rows of a CSV file, checked and corrected on a page
- [Bring the old data over](moving.md): a script that moves an existing database
- [Notices](notices.md): one sentence to a person, or to everybody with a right
- [Rights](rights.md): who sees and changes what
- [Storage](storage.md): Postgres in place of the memory
- [Files](files.md): a bucket or a folder of your own
- [Another program](another-program.md): a website, a tablet or a script that uses the same records
- [Agents](agents.md): your records as tools over MCP
- [Limits](limits.md): what version 0.1 leaves out
