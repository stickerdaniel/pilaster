# Import a file

A resource with `imports` takes the rows of a file. The server creates or changes one record for each row and goes on after its caller has left, like an [action on many records](actions.md#run-it-on-many-records).

Version 0.1 has the import on the server and no page for it yet. A script or an agent sends the rows.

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

## Who may import

A person needs these rights together:

- the right of the session and the right of `imports`
- both rights of the resource, for its list and for a record
- each right of the command that creates a record
- each right of the command that changes one, for a file that may change records

The server asks for them at the check, at the start, at each part and at least every second while the import works. Once one of them is gone, the import begins no other row.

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
	const store = yield* StoreApi.client;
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

## What the check says

| Part of a row           | What it means                                                                                                                               |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                    | the ID of the record that is there, or `own`                                                                                                |
| `revision`              | the revision of the record that is there, or `null` for a new one                                                                           |
| `how`                   | what found the record: `id`, `key` for the field of `by`, `file` for the same row of an earlier import, `values` for a record that is equal |
| `met`                   | the records that the row found, up to those that make it unclear                                                                            |
| `values`                | the values that would be sent. For a record that is there, only those that change                                                           |
| `record` and `labels`   | the values of today, and the names of the records they point at                                                                             |
| `refusals` and `reason` | why the row would stay out, for each field and as one sentence                                                                              |

The check answers with what this person may see. A record that is hidden from them leaves no sign, so a row with its SKU reads as new. The import then makes a second record with this SKU. The same happens when the field of `by` is hidden from the person.

A row stays out when two records share its SKU, or when a name fits two records. Its reason asks for the ID.

## Rows whose record is there

`existing: 'leaveOut'` creates new records alone, and the server refuses a part that has a row with a `revision`. The script above leaves these rows out by itself. `existing: 'change'` also changes the records that a row found. A row changes the fields it sends and keeps the others. For a list of references, send the whole list: a reference that this person may not see stays on the record, and neither the check nor the reason names it. When somebody else changed one of these fields after the check, the row stays out and its reason has their name.

The server looks for the SKU once more before each row. A record that somebody made meanwhile stays as it is, and the row reads "already there". A SKU that stands twice in one file makes one record, and the later line names the earlier one.

To work on the records of an import, start an [action on many records](actions.md#run-it-on-many-records) with `chosen: { run: id }`. It takes the records that this import made and none that it changed. Another person gets `PilasterRunMissing`.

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
