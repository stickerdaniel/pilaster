# Import a file

A resource with `imports` takes the rows of a CSV file. The button "Import" stands above its list and opens a page such as `/products/import`. The server creates or changes one record for each row and goes on after the person has closed the page, like an [action on many records](actions.md#run-it-on-many-records).

A [script](#import-from-a-script) or an agent can send the rows too. To move the rows of an existing database with their IDs and old times, [bring them](moving.md) from your server.

## Declare it

```ts goods.ts
import * as Domain from '@alchemy.run/domain';
import * as RpcMiddleware from 'effect/rpc/RpcMiddleware';
import * as Schema from 'effect/Schema';
import { Records } from './records.ts';
import { SignedIn, type CurrentPerson } from './session.ts';

export class NotAllowed extends Schema.TaggedError<NotAllowed>()('NotAllowed', {}) {}

export class MayImport extends RpcMiddleware.Service<MayImport, { requires: CurrentPerson }>()(
	'MayImport',
	{ error: NotAllowed }
) {}

const Product = Schema.Struct({
	id: Schema.String,
	name: Schema.String.check(Schema.isNonEmpty()),
	sku: Schema.String.annotate({ title: 'SKU' }),
	price: Schema.Number
});

export class ProductRecord extends Records.Aggregate('Product', {
	schema: Product,
	right: SignedIn
}) {}

export class Products extends Records.Resource('Products', {
	from: ProductRecord,
	right: SignedIn,
	title: 'name',
	imports: { right: MayImport, by: 'sku' }
}) {}

export const resources = Records.all(Products);

export class Store extends Domain.Model('Store', resources) {}
export class StoreApi extends Domain.Api('StoreApi', { model: Store }) {}
```

`imports` takes a right, or a right and `by`. `by` names a field with a text or a whole number that finds a record again, such as a SKU. The table gets an index for it. Without `by`, only the ID finds a record.

The model needs everything that `Records.all` returned, and the server needs [`Records.People`](rights.md#who-a-run-works-for).

A server does not start when `by` is a field that no person fills in or holds neither a text nor a whole number, when an action of the resource is called `Import`, or when a field has the title "Why this row stayed out".

## Bring a file in

1. **Choose a file.** The page takes a CSV file with up to 50,000 rows, 100 columns and 20 MB, and refuses another one before it sends anything. "Download" under "Example" saves one with the columns of the list and a row to replace.
2. **Match the columns.** A column finds its field by the title, by the name in the code or by one of its [other headings](#other-headings). The person chooses a field for each other column or leaves it out. A column that can be read in two ways, such as `01/02/2026`, shows one of its cells both ways and waits for a choice.
3. **Check.** The page says for each row whether it makes a record, changes one or stays out, and why. Of two rows that share a value of [`unique`](fields.md#one-value-one-record), the later one stays out with "The Email stands in line 5 too." Nothing is written yet. The person corrects a cell on the page, chooses one supplier for all rows with the same wrong name, or saves the wrong rows as a file with the reason behind each.
4. **Import.** The page sends the rows and goes back to the list. The browser asks before it closes the tab until the last row has arrived. "Your actions" shows how far the import is, on another device too, and keeps the file of the wrong rows for 7 days.

A person corrects that file and imports it. The column "Why this row stayed out" is passed over.

A row whose record is there stays out until the person chooses "Change them". The page then lists each field that would change, with a tick. A spreadsheet rewrites cells that nobody touched: `0012` becomes `12`, and `3/4` becomes a day. A person who takes the tick away from such a field keeps its values. When another change puts the field [out of use](resources.md#fill-in-a-field-only-while-it-is-in-use), the page lists what it gets.

An exported file fits as it is. It has the column "ID", and a cell that still says what the list says changes nothing. A [number from other records](dashboards.md#show-numbers-in-each-row) is passed over.

"Your actions" can take an import back. It archives the records that the import made, also those that somebody changed since. The button is there with `onMany: ['Archive']`, or with `many: true` on [your own action that archives](actions.md#archive-with-a-rule-of-your-own):

```ts shelf.ts
import { MayImport, ProductRecord } from './goods.ts';
import { Records } from './records.ts';
import { SignedIn } from './session.ts';

export class Shelf extends Records.Resource('Shelf', {
	from: ProductRecord,
	right: SignedIn,
	title: 'name',
	onMany: ['Archive'],
	exports: SignedIn,
	imports: { right: MayImport, by: 'sku' }
}) {}
```

The page needs `https` or `localhost`. It knows a file again by its hash, and a browser makes one only there.

### Other headings

`headings` names the words that the files of your suppliers use for a field:

```ts headings.ts
import * as Schema from 'effect/Schema';

export const Sku = Schema.String.annotate({
	title: 'SKU',
	admin: { headings: ['Art. no.', 'Item code'] }
});
```

Upper case, accents, spaces and signs make no difference. A column that fits two fields is matched to neither.

### What a cell can say

| Field                                                                              | The cell                                                                                                                                                                                                                                                        |
| ---------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| a reference to another record                                                      | its ID, its title, or its email address, slug or field of `by`. A name that two records have asks for the ID                                                                                                                                                    |
| an address                                                                         | one column for each line, from "Address, Street and number" to "Address, Country"                                                                                                                                                                               |
| a text in several languages                                                        | one column for each language. A column with the title alone is the first language                                                                                                                                                                               |
| several references, parts, keys and values, a text with markup, a [file](files.md) | nothing, the column is left out                                                                                                                                                                                                                                 |
| a [secret](fields.md#a-secret)                                                     | nothing, and the browser keeps the cells to itself. Type it in the form of the record                                                                                                                                                                           |
| a value [copied from another record](fields.md#copy-a-field-of-a-chosen-record)    | nothing, the column is left out. The server copies the value, and the check names it                                                                                                                                                                            |
| a field type of your own                                                           | what its [`read`](fields.md#a-field-type-of-your-own) takes                                                                                                                                                                                                     |
| an empty cell                                                                      | nothing: a new record has the value that the form starts with, and a record that is there keeps its value. A field [out of use](resources.md#fill-in-a-field-only-while-it-is-in-use) is emptied or set to its fixed value all the same, and the check names it |

The browser empties a column whose heading names a secret, also when the person does not see this field. A password under any other heading, such as "PW", goes to the server as it is, and the server keeps the rows that were left out for 7 days. Take such a column out of the file first.

A script that sends rows itself gives a secret as `Domain.Sealed(Schema.String).plain('Mailbox/7', text)`. The server empties every other text for a secret before it stores the rows, and leaves these rows out. This holds for a value that the server sealed before, too: an import takes new secrets alone. Send the cell of a secret empty in `cells`, which the panel shows for a row that was left out.

## Who may import

A person needs these rights together:

- the right of the session and the right of `imports`
- both rights of the resource, for its list and for a record
- each right of the command that creates a record
- each right of the command that changes one, for a file that may change records

A person without them sees no button, and the address of the page answers like an unknown one.

The server asks for them at the check, at the start, at each part and at least every second while the import works. Once one of them is gone, the import begins no other row.

Reading the import asks for the same rights. Without them `PilasterImportLeft` refuses its rows, and `PilasterRunAnswer` counts the rows that stayed out and leaves their reasons empty, without the file name and the columns.

A reason says what the person could see when the import ran. It stays as it is when a field or a record is closed to them later.

Each row runs through `CreateProduct` or `UpdateProduct`, so [hidden and read-only fields](rights.md#which-fields-a-person-sees), checks and `decide` hold for it.

## Import from a script

```ts restock.ts
import * as Effect from 'effect/Effect';
import { StoreApi } from './goods.ts';

const lines = [
	{ line: 1, cells: ['Mug', 'M-1', '12'], values: { name: 'Mug', sku: 'M-1', price: 12 } },
	{ line: 2, cells: ['Cup', 'C-1', '-'], values: { name: 'Cup', sku: 'C-1', price: null } }
];

export const restock = Effect.gen(function* () {
	const store = yield* StoreApi.Client;
	const id = 'import-3b0e6f7a-52c1-4d0e-9a64-8f1d2c7b5e90';
	const checked = yield* store.PilasterImportCheck({
		of: 'Products',
		rows: lines.map(({ line, values }) => ({
			line,
			id: null,
			own: `restock-2027-01-04-${line}`,
			values,
			names: {},
			unread: []
		}))
	});
	const fresh = checked.filter(({ revision }) => revision === null);
	yield* store.ProductImport({
		id,
		file: 'restock.csv',
		columns: ['Name', 'SKU', 'Price'],
		rows: fresh.length,
		parts: 1,
		existing: 'leaveOut'
	});
	yield* store.PilasterImportRows({
		id,
		part: 0,
		rows: fresh.map(({ line, id, revision, met, values, reason }) => ({
			line,
			id,
			revision,
			met,
			values,
			cells: lines.find((each) => each.line === line)?.cells ?? [],
			reason
		}))
	});
	const answer = yield* store
		.PilasterRunAnswer({ id })
		.pipe(
			Effect.delay('2 seconds'),
			Effect.repeat({ until: ({ stands }) => stands._tag === 'Ended' })
		);
	const left = yield* store.PilasterImportLeft({ id, after: null });
	return { answer, left };
});
```

1. **`PilasterImportCheck`** says what would happen to up to 500 rows and writes nothing. `own` is the ID that a new record gets, so take one that stays the same for the same row of the same file. `names` has the name of another record for a field that points at one, such as `{ supplierId: 'Hollow Oak Goods' }`. `unread` names the fields whose cell no reader understood.
2. **`ProductImport`** starts the import. Its `id` begins with `import-` and has 8 to 200 characters. A second start with the same `id` answers `PilasterRunIdTaken`, so a script that starts twice imports once. Draw the rest of the `id` at random, once for each file, because everybody who may import can find out whether an `id` is taken.
3. **`PilasterImportRows`** sends one part with at most 500 rows. `parts` says how many come, up to 1,000. A part that arrives twice counts once. An import ends when 10 minutes pass without a new part, and then no row was written. Take fewer rows for a part when your proxy refuses it: 500 rows of 8 long fields have about 0.8 MB, and nginx takes 1 MB unless you raise `client_max_body_size`.
4. **`PilasterRunAnswer`** says how the import stands, and `PilasterCancelRun` stops it.
5. **`PilasterImportLeft`** has the cells and the reason of each row that stayed out. Send `next` as `after` for the page that follows.

A row with a `reason` stays out and stands in the last answer with its cells. A row without the check goes in too, and the server looks at it by itself. A row that the server cannot read stays out alone, and the server's log has the cause.

An agent gets the same calls as tools. [Expose](agents.md#serve-the-tools) the five of them.

### Run a script

A script signs in as a person and has the rights of this person. `Session` and `withToken` are in [`session.ts`](../examples/shop/src/session.ts) of the example:

```ts run-restock.ts
import * as Effect from 'effect/Effect';
import * as FetchHttpClient from 'effect/http/FetchHttpClient';
import * as Layer from 'effect/Layer';
import * as Schema from 'effect/Schema';
import { StoreApi } from './goods.ts';
import { restock } from './restock.ts';
import { Session, withToken } from './session.ts';

const API = 'http://127.0.0.1:3000/api';

const answer = await fetch(`${API}/sign-in`, {
	method: 'POST',
	headers: { 'content-type': 'application/json' },
	body: JSON.stringify({ email: 'ada@example.com', password: 'lovelace' })
});
const { token } = await Schema.decodeUnknownPromise(Session)(await answer.json());

const StoreClient = StoreApi.layerClientHttp(API).pipe(
	Layer.provide(withToken(Effect.succeed(token))),
	Layer.provide(FetchHttpClient.layer)
);

console.log(await Effect.runPromise(restock.pipe(Effect.provide(StoreClient))));
```

`node run-restock.ts` starts it. Every script on these pages that asks for the `Client` of an Api runs this way.

## What the check says

| Part of a row           | What it means                                                                                                                               |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                    | the ID of the record that is there, or `own`                                                                                                |
| `revision`              | the revision of the record that is there, or `null` for a new one                                                                           |
| `how`                   | what found the record: `id`, `key` for the field of `by`, `file` for the same row of an earlier import, `values` for a record that is equal |
| `met`                   | the records that the row found, up to those that make it unclear                                                                            |
| `values`                | the values that would be sent. For a record that is there, only those that change                                                           |
| `record` and `labels`   | the values of today, and the names of the records they point at                                                                             |
| `unique`                | the values of the record after the import that [no other record may have](fields.md#one-value-one-record), as far as this person sees them  |
| `refusals` and `reason` | why the row would stay out, for each field and as one sentence                                                                              |

The check answers with what this person may see. A record that is hidden from them leaves no sign, so a row with its SKU reads as new. The import then makes a second record with this SKU. The same happens when the field of `by` is hidden from the person. `unique` has a value that the server makes for each new record, such as a code, only when the row names it.

`names` takes the ID of the other record or its title. When neither fits, one record with this email address, slug or value of `by` does, if the person may see that field.

A row stays out when two records share its SKU, or when a name fits two records. Its reason asks for the ID.

The check asks about each row alone. The page compares `unique` over the whole file, and a script does the same when it has to know the doubles before the start. Both compare the new rows and the rows that change one of these fields, so two records that [share a value from before](fields.md#switch-it-on-later) keep their changes. Three rows that name one [free locker](fields.md#offer-the-records-that-are-still-free) all pass it. The import then saves the first and names the other two among the rows that stayed out. [Limits](limits.md#import-a-file) names how long many such rows take.

## Rows whose record is there

`existing: 'leaveOut'` creates new records alone, and the server refuses a part that has a row with a `revision`. The script above leaves these rows out by itself. `existing: 'change'` also changes the records that a row found. A row changes the fields it sends and keeps the others. For a list of references, send the whole list: a reference that this person may not see stays on the record, and neither the check nor the reason names it. When somebody else changed one of these fields after the check, the row stays out and its reason has their name.

The server looks for the SKU once more before each row. A record that somebody made meanwhile stays as it is, and the row reads "already there". A SKU that stands twice in one file makes one record, and the later line names the earlier one.

To work on the records of an import, start an [action on many records](actions.md#run-it-on-many-records) with `chosen: { run: id }`. It takes the records that this import made and none that it changed. `made` in the answer has their number. Another person gets `PilasterRunMissing`.

## A policy that hears each row

Each row is one command, so a policy of your own hears one event for each record. `Records.isImport` tells these events from the others:

```ts welcome.ts
import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import { ProductRecord } from './goods.ts';
import { Records } from './records.ts';

export class NewProduct extends Domain.Policy('NewProduct', {
	from: ProductRecord,
	on: [ProductRecord.Created]
}) {}

export const NewProductLive = NewProduct.toLayer(
	Effect.succeed(({ event, envelope }) =>
		Records.isImport(envelope) ? Effect.void : Effect.logInfo(`New: ${event.record.id}`)
	)
);
```

The generated commands refuse a command ID of a caller that begins with `import-`. A `Domain.Command` of your own takes each command ID, so call `Records.isImport` in a policy only for events of the generated commands.

## How long the rows stay

[Storage](storage.md#where-an-import-stands) names each place of a value and when the server empties it.
