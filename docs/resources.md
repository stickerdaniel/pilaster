# Resources

A resource is one kind of record in the admin, such as the products of the shop. You describe it once with `Records.Resource`, and a person gets:

- a list with columns, a search, filters, sorts and pages of 25, 50, 100 or [all rows](#all-rows-on-one-page), where they [choose the columns](#columns-and-page-size)
- a form to create a record and to edit it, which the key `C` opens from the list for a new record
- a page for each record, with its fields and its history
- an action to archive a record, and a list of the [archived ones](actions.md#restore-an-archived-record)

## Options

`from`, `right` and `title` are required.

| Option             | What it sets                                                                                                       | Without it                                  |
| ------------------ | ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------- |
| `from`             | the aggregate with the schema                                                                                      |                                             |
| `right`            | the right to read the list and the page                                                                            |                                             |
| `title`            | the field that names a record in links, headings and choices                                                       |                                             |
| `subtitle`         | the field in a [second line below the title](#tell-two-records-of-one-name-apart)                                  | the title stands alone                      |
| `search`           | the fields that the search reads                                                                                   | the list has no search                      |
| `inSearch`         | `false` keeps the records out of the [search over all resources](#search-over-all-resources)                       | they are in it                              |
| `filters`          | the fields with a [filter](#filter-a-list), of any kind but a list and parts                                       | the list has the links for archived records |
| `open`             | the values of filters that count as open in the [question before an archive](actions.md#what-still-names-a-record) | the question has one number                 |
| `filterGroups`     | filters by yes or no that [stand together](#filter-a-list)                                                         | each filter stands alone                    |
| `sorts`            | the columns that sort the list, the first one at the start                                                         | the list has the order of the `id`          |
| `sort`             | the [order at the start](#when-a-record-was-created-and-changed), such as the newest first                         | the first of `sorts`, upwards               |
| `list`             | the columns a list starts with                                                                                     | every field but the `id`                    |
| `editInList`       | the columns that a person [changes in the list](#change-a-value-in-the-list)                                       | the form alone changes a record             |
| `exports`          | the right to [save the list as a file](#export-a-list)                                                             | the list has no export                      |
| `sharesViews`      | the right to [share a view of the list](#views-that-a-team-shares), or `false`                                     | the right to change the records             |
| `detail`           | the rows of the page                                                                                               | every field, and the `id` at the end        |
| `sections`         | groups of fields on the page and in the form                                                                       | one group                                   |
| `widths`           | the width of a column in pixels                                                                                    | the width of its field type                 |
| `suggests`         | the [first value](#suggest-a-first-value) of an input, such as the price of the chosen kind                        | an input starts empty                       |
| `noun`             | the words for one record and for many                                                                              | made from the name of the resource          |
| `group`            | a heading in the menu above the resource                                                                           | no heading                                  |
| `inMenu`           | `false` takes the list out of the menu                                                                             | in the menu                                 |
| `pinned`           | `true` pins the list on the [first day](pages.md#a-menu-of-more-than-12-lists)                                     | the first list of a group is pinned         |
| `alsoCalled`       | other words that [find the list](pages.md#a-menu-of-more-than-12-lists)                                            | its name and its group find it              |
| `links`            | links on the page, in the menu of a row and above the list                                                         | none                                        |
| `lists`            | the lists of other resources on the page                                                                           | none                                        |
| `waits`            | a filter for the [records that wait](#how-many-records-wait), such as `{ paid: false }`                            | no number in the menu                       |
| `lenses`           | [second lists](lenses.md), each for one task                                                                       | none                                        |
| `calendar`         | the two times of a record that place it in a [calendar](calendars.md)                                              | no calendar                                 |
| `note`             | a short text beside the name, such as "3 seats", in a [calendar](calendars.md#options)                             | no text                                     |
| `create`, `update` | an [action](actions.md) of your own in place of the form                                                           | the forms made from the schema              |
| `copies`           | `true` offers a [copy](#copy-a-record) of each record                                                              | no record has a copy                        |
| `actions`          | [actions](actions.md) of your own                                                                                  | archive alone                               |
| `version`          | a number to raise after a [change of the schema](storage.md)                                                       | 0                                           |

Each record also has these fields. The start stops when a field of your own has one of the names:

| Field                      | What it says                                                                   |
| -------------------------- | ------------------------------------------------------------------------------ |
| `archived`                 | yes or no                                                                      |
| `revision`                 | a number that grows with each change                                           |
| `archivedAt`, `archivedBy` | [when it was archived and by whom](actions.md#restore-an-archived-record)      |
| `createdAt`, `changedAt`   | [when it was created and last changed](#when-a-record-was-created-and-changed) |

The start also stops, and names the field, when another name is taken: `listPlace` in an [`ordered`](#an-order-that-people-make) aggregate, `record`, `by` or `wasLinked` for one of the two records of a link, and a part of the address, such as `page` or `sort`, for a filter or a reference.

## When a record was created and changed

The page of a record shows "Created" and "Updated". A person adds both to a list with the button "Columns", and sorts by them. You declare nothing for it. In a [lens](lenses.md), the times sort when its `list` or its `sort` names them. A list of tickets that opens with the newest on top and shows its time from the start is `tickets.ts`:

```ts tickets.ts
import * as Schema from 'effect/Schema';
import { Records } from './records.ts';
import { SignedIn } from './session.ts';

const Ticket = Schema.Struct({
	id: Schema.String,
	subject: Schema.String.check(Schema.isNonEmpty())
});

export class TicketRecord extends Records.Aggregate('Ticket', {
	schema: Ticket,
	right: SignedIn
}) {}

export class Tickets extends Records.Resource('Tickets', {
	from: TicketRecord,
	right: SignedIn,
	title: 'subject',
	sorts: ['subject'],
	sort: { by: 'createdAt', descending: true },
	list: ['subject', 'createdAt']
}) {}
```

`sort` takes each field that can sort, also one that `sorts` leaves out. A lens without a `sort` of its own starts in the same order.

A list sorts texts by their letters without case and accents, in one order for every language: "Ärzte" stands beside "Arzt", and "Bracket 10" before "Bracket 2".

- "Updated" is the time of the newest entry in the history. A save, an archive, a restore, "Undo" and an [action of your own](actions.md) move it. A move in the [order of the list](#an-order-that-people-make) leaves it as it is, although the history names the move.
- A [link](#link-two-records) has both times. A link that was removed and made again was created on the day it was made again.
- A resource over `Records.ByHand` has neither field, and its page reads both times from the history.

## An order that people make

With `ordered` on the aggregate, people put the records of a list in an order, and everybody finds this order. This is `chapters.ts`:

```ts chapters.ts
import * as Schema from 'effect/Schema';
import * as Admin from 'pilaster';
import { Records } from './records.ts';
import { SignedIn } from './session.ts';

const Book = Schema.Struct({ id: Schema.String, name: Schema.String });

export class BookRecord extends Records.Aggregate('Book', {
	schema: Book,
	right: SignedIn,
	ordered: true
}) {}

const Chapter = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	bookId: Schema.String.pipe(Admin.refersTo(() => BookRecord.schema))
});

export class ChapterRecord extends Records.Aggregate('Chapter', {
	schema: Chapter,
	right: SignedIn,
	ordered: { within: 'bookId' }
}) {}

export class Books extends Records.Resource('Books', {
	from: BookRecord,
	right: SignedIn,
	title: 'name',
	lists: [{ of: () => Chapters, through: 'bookId' }]
}) {}

export class Chapters extends Records.Resource('Chapters', {
	from: ChapterRecord,
	right: SignedIn,
	title: 'name',
	filters: ['bookId']
}) {}
```

`true` makes one order of all records. `within` names a reference to one other record and makes an order for each of them: the list on the page of a book has it, and so has the list of chapters under a filter by one book.

- A person drags a row by its handle, or lifts it with Enter, moves it with the arrows and places it with Enter. "Move to …" in the menu of the row takes a number, also one on another page.
- A new record stands at the end, and so does one that gets another book. A restored record comes back to its place.
- Under a filter, a record stands directly behind the row above it, before the records that the filter hides.
- When somebody moved or archived a neighbour in the meantime, the person reads "The list has changed." and sees the new order. The record stays where it was.
- The head of the first column brings the own order back after a sort by another column.
- A [lens](lenses.md) has the order and the handles when it has no `sort`. The list of the archived records and a list with [all rows on one page](#all-rows-on-one-page) have no handles.

When records exist already, add `ordered`, [raise `version`](storage.md#change-a-schema) by one, and they stand in the order of their creation. Raise it again when `true` becomes `{ within }`, or the other way round. `Records.ByHand` and `Records.Link` do not take `ordered`.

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
	filters: ['paid', 'pieces'],
	sorts: ['pieces']
}) {}
```

The `title` of an order is its product. So its page has the name of the product as the heading, and a row with the link to the product.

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

While the form of a stored record with a relation is open, the page reads this record again every 15 seconds. When somebody lets the person see a related record again, it comes back into the form, and the message that the person can no longer remove it goes. What the person typed stays. A tab in the background asks for nothing.

## Tell two records of one name apart

`subtitle` names a field that stands in small letters below the title. Two customers with the name Kim Lee then have their email addresses to tell them apart. This is `customers.ts`:

```ts customers.ts
import * as Schema from 'effect/Schema';
import * as Admin from 'pilaster';
import { Records } from './records.ts';
import { SignedIn } from './session.ts';

const Customer = Schema.Struct({
	id: Schema.String,
	name: Schema.String.check(Schema.isNonEmpty()),
	email: Admin.Email(),
	city: Schema.String
});

export class CustomerRecord extends Records.Aggregate('Customer', {
	schema: Customer,
	right: SignedIn
}) {}

export class Customers extends Records.Resource('Customers', {
	from: CustomerRecord,
	right: SignedIn,
	title: 'name',
	subtitle: 'email',
	search: ['name', 'email'],
	list: ['name', 'city'],
	detail: ['name', 'city']
}) {}
```

A person reads the line in the list, on the page, in the preview of a link, in the search over all resources, and where they choose a customer in a form or a filter. A [calendar](calendars.md) has it at the ticks and at the head of a column. A number stands there with the name of its field, such as `Seats 10`.

A cell of another list, a bar or a block of a calendar and an export show the title alone. When two boxes share a name there, put the house into the name, such as `North 1`.

The entry in the menu of a row that keeps one customer in the list has the line in brackets, such as `Only Kim Lee (kim@north.example)`. An archived customer has the title alone there.

The question before an action on several records names them by their titles. Where two of them have the same title, each has its line in brackets, such as `Kim Lee (kim@north.example)`.

- The line is left out where the field already has a column or a row. Take the field out of `list` and `detail` to see the line there.
- A person from whom the field is [hidden](rights.md) sees the title alone, and so do they for a record without a value.
- The field is a short text, a number, a time, a date, a choice, an email address, a slug, a country, an amount or a [relation](fields.md#from-an-annotation) to one record. Every other kind stops the admin at the start with a message.
- A relation shows the name of the related record, such as the owner of a dog. A person who may not see that name reads the title alone. So does everybody when the `title` of the related record is a relation itself.
- In a list, a [cell of your own](#change-a-cell-or-a-page) for the title has no second line.
- A source of your own sends the value as `detail` beside the `id` and the `label` of a choice, and for a relation the name of the related record. Without it a form and a filter show the title alone.

## Copy a record

With `copies: true` the menu of a row and the page of a record offer "Duplicate". A person who may create a record gets the form for a new one, filled with the values they see. This is `workshops.ts`:

```ts workshops.ts
import * as Schema from 'effect/Schema';
import * as Admin from 'pilaster';
import { Records } from './records.ts';
import { SignedIn } from './session.ts';

const Workshop = Schema.Struct({
	id: Schema.String,
	name: Schema.String.check(Schema.isNonEmpty()),
	seats: Schema.Int,
	slug: Schema.NullOr(Admin.Slug({ from: 'name' }))
});

export class WorkshopRecord extends Records.Aggregate('Workshop', {
	schema: Workshop,
	right: SignedIn
}) {}

export class Workshops extends Records.Resource('Workshops', {
	from: WorkshopRecord,
	right: SignedIn,
	title: 'name',
	copies: true
}) {}
```

The form says which record it copies, and nothing is stored before the person saves. The new record has an id and a history of its own.

| What the record has                                                                                      | What the form has                                                          |
| -------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| a value the person sees and may write                                                                    | the same value                                                             |
| [parts](fields.md#parts-of-a-record)                                                                     | the same parts, each with an id of its own                                 |
| a relation to a record that is archived                                                                  | an empty box, as in every form for a new record                            |
| a list of relations or a part with an archived record                                                    | the same values. The person takes the archived record out before they save |
| a value from a default that `Effect.sync` makes for each record, such as a code or a time, in a part too | what every new record or part starts with                                  |
| a slug, a file or a picture, in a part too                                                               | an empty field                                                             |
| a value that [one record alone](fields.md#one-value-one-record) may have                                 | an empty field                                                             |
| values that are [unique together](fields.md#several-fields-together)                                     | the same values. The person changes one of them before they save           |
| parts whose `title` is a file, such as the pictures of a product                                         | no part                                                                    |
| a field that is [hidden](rights.md) or read only, and a relation that a rule hides on some records       | the value every new record starts with                                     |

A [`create` action of your own](actions.md) gets the values of the inputs that are named like a field of the record, except `id`. An action without such an input stops the admin at the start with a message. The address of the form is `/workshops/new?copy-of=<id>`, so a page of your own can link to it.

A [lens](lenses.md) offers no new record, so its rows and pages have no "Duplicate" either.

## When a part is a record of its own

[Parts](fields.md#parts-of-a-record) stand inside a record, and a [relation](#refer-to-another-record) leads to another one. Make it a record of its own as soon as one row of this table asks for it:

| Question                                             | Parts           | A record of its own  |
| ---------------------------------------------------- | --------------- | -------------------- |
| Does another record refer to it?                     | no              | yes                  |
| Does a person search, filter or sort a list of them? | no              | yes                  |
| Do other people have the right to see or change it?  | the same people | rights of its own    |
| Does it stay when the record is archived?            | no              | yes                  |
| How many does a record have?                         | at most 200     | any number           |
| Where does a person read its history?                | with the record | on a page of its own |

The sizes of a mug are parts. The orders of a mug are records. The price that a supplier asks for a mug belongs to both, so it is a [link](#link-two-records).

A record can also have one of something. The contract of a supplier has a page of its own, so it is a record, and the page of the supplier shows a list with one row. The office of a supplier needs no page, so it is a list of parts with `most: 1`:

```ts suppliers.ts
import * as Schema from 'effect/Schema';
import * as Admin from 'pilaster';
import { Records } from './records.ts';
import { SignedIn } from './session.ts';

const Office = Schema.Struct({
	id: Schema.String,
	street: Schema.String.check(Schema.isNonEmpty()),
	city: Schema.String.check(Schema.isNonEmpty())
});

const Supplier = Schema.Struct({
	id: Schema.String,
	name: Schema.String.check(Schema.isNonEmpty()),
	office: Admin.Parts(Office, {
		title: 'city',
		most: 1,
		noun: { one: 'office', other: 'offices' }
	})
});

export class SupplierRecord extends Records.Aggregate('Supplier', {
	schema: Supplier,
	right: SignedIn
}) {}

const Contract = Schema.Struct({
	id: Schema.String,
	supplierId: Schema.String.pipe(Admin.refersTo(() => SupplierRecord.schema)),
	endsOn: Schema.String.annotate({ admin: { kind: 'date' } })
});

export class ContractRecord extends Records.Aggregate('Contract', {
	schema: Contract,
	right: SignedIn
}) {}

export class Contracts extends Records.Resource('Contracts', {
	from: ContractRecord,
	right: SignedIn,
	title: 'supplierId'
}) {}

export class Suppliers extends Records.Resource('Suppliers', {
	from: SupplierRecord,
	right: SignedIn,
	title: 'name',
	lists: [{ of: () => Contracts, through: 'supplierId' }]
}) {}
```

The types of the command refuse a second office. A second contract is possible, and the list then has two rows.

## Link two records

A supplier delivers many products, a product has many suppliers, and each pair has a price of its own. `Records.Link` declares such a pair. This is `supplies.ts`, with `SupplierRecord` from `suppliers.ts`:

```ts supplies.ts
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import * as Admin from 'pilaster';
import { Records } from './records.ts';
import { SignedIn } from './session.ts';
import { ProductRecord } from './shop.ts';
import { SupplierRecord } from './suppliers.ts';

const Supply = Schema.Struct({
	productId: Schema.String.pipe(Admin.refersTo(() => ProductRecord.schema)),
	supplierId: Schema.String.pipe(Admin.refersTo(() => SupplierRecord.schema)),
	cost: Schema.Int.check(Schema.isGreaterThan(0)),
	orderNumber: Schema.String.pipe(Schema.withDecodingDefaultKey(Effect.succeed('')))
});

export class SupplyRecord extends Records.Link('Supply', {
	schema: Supply,
	between: ['productId', 'supplierId'],
	right: SignedIn
}) {}

export class Supplies extends Records.Resource('Supplies', {
	from: SupplyRecord,
	right: SignedIn,
	noun: { one: 'supplier price', other: 'supplier prices' },
	sorts: ['cost']
}) {}
```

`lists: [{ of: () => Supplies, through: 'productId' }]` puts the links on the page of a product, and `through: 'supplierId'` on the page of a supplier. Put `Supplies` into `Records.all` and into the panel, like every resource.

On the page of a product, the list has the title "Suppliers", and each name in it leads to the supplier. "Add suppliers" opens a panel beside the page. The person chooses up to 50 suppliers there and gives the other values once, for all of them. A supplier that is linked already stands in the choice with the words "Linked already". The menu of a row changes or removes the link. The page of an archived product has no "Add suppliers". When two kinds of links lead from a product to suppliers, the lists, the buttons and the panels have the names of the links in place of "Suppliers".

| Option           | What it sets                                                                                                   |
| ---------------- | -------------------------------------------------------------------------------------------------------------- |
| `schema`         | the fields of the link, without an `id`                                                                        |
| `between`        | the two fields that name the records. Each refers to one record, never null                                    |
| `right`          | the right to link, change and remove. It is apart from the rights of the two records                           |
| `sees`, `access` | the rules of a record, as in [Rights](rights.md)                                                               |
| `offers`         | which records a reference takes, as in [Fields](fields.md#offer-only-the-records-that-fit)                     |
| `when`           | while which value a field is used, as in [its section](#fill-in-a-field-only-while-it-is-in-use)               |
| `derives`        | which fields are copied from one of the two records, as in [Fields](fields.md#copy-a-field-of-a-chosen-record) |

- A pair has one link. A second one is refused with `LinkExists`, which names the record that is linked already.
- The ID is made from both, such as `mug:acme`. A `:` or a `%` in an ID is written as `%3A` or `%25`.
- `AddSupply` takes a list of IDs for each side and at most 50 pairs. All of them are saved, or none. `UpdateSupply` changes the other fields, and `RemoveSupply` ends the link. Both records stay.
- `offers` can follow the other fields of the link. The start refuses `follows` on a field of `between`, because one "Add" takes several records there.
- `derives` gives each link its own copy, such as the fee of a course on the day of the enrolment. One "Add" with two courses copies two fees. Records that need different values in another field, because `when` reads the copy, are added one after another. A change of the link leaves the fee as it is.
- A link from before `derives` has an empty copy. It gets its fee when a script removes it and adds it again.
- A link that was removed can be made again. It keeps its [history](#links-in-the-history). The removal of a link with `derives` has no "Undo", because the new link would copy the fee of today.
- `title` is the second field of `between` when you leave it out, and both fields are filters. The list stands in the menu once the resource has a `group`.
- A link holds no [file](files.md) and takes no [import from a file](import.md). It has no [copy](#copy-a-record) either, because a pair has one link. `exports`, `lenses` and `calendar` work as for every resource.
- A link has no `commands` of its own, so the start refuses an action of yours with [`many: true`](actions.md#run-it-on-many-records) on it. A pair that people work on, such as an enrolment that gets an invoice, is a record of its own with both references and [`unique: [['studentId', 'courseId']]`](fields.md#several-fields-together).
- Both fields of `between` can refer to the same resource, such as a product and its spare part. The panel leaves the record of the page out of the choice, and the server takes a link of a record with itself from a script unless your project checks it.
- A field cannot refer to a link. Refer to one of its two records.

"At most five suppliers for a product" is a rule over many links, and no stream of one link can check it. Write an aggregate by hand for such a rule.

A link goes with its records: once one of them is [deleted for good](storage.md#delete-a-record-for-good), the values of its links are removed as well. The [question before it](actions.md#what-still-names-a-record) has the number of these links.

### Links in the history

The history of a product and of a supplier says who linked them, changed the link or removed it. These entries stand among those of the record, in the order of time: "Linked ACME", "Changed the link to ACME", "Removed ACME", with the values of the link below. The name leads to the page of the link. When two kinds of links lead to suppliers, each entry has the name of its kind behind it.

- The page has the newest 25 entries about links. "Show earlier entries" will load the ones before them.
- An entry about a link has no button "Go back to this".
- Links from before the admin had these entries, and links that a script wrote, stand there too.
- Once the supplier is [deleted for good](storage.md#delete-a-record-for-good), "A link to a deleted supplier ended" takes the place of all entries about it. [Rights](rights.md#which-links-a-person-sees) says who reads what.

### Bring links from another system

`bring` writes links from a script. It runs on the server, beside the layer of the model:

```ts bring-supplies.ts
import * as Effect from 'effect/Effect';
import { SupplyRecord } from './supplies.ts';

export const bringSupplies = Effect.gen(function* () {
	yield* SupplyRecord.bring([{ productId: 'mug', supplierId: 'acme', cost: 400 }], {
		commandId: 'supplies of 2026'
	});
});
```

A second run with the same links changes nothing. A pair that is linked already keeps its values, and a pair with a deleted record is left out, also one that was deleted before the link existed. `bring` asks no person and no right. When the schema refuses a value of a new link, `bring` writes none of the links and ends with an error that names each refused pair, its field and the reason. A check that throws over a new link refuses it too. A field that a row leaves out gets the value that it has when a person adds the link. Use it in place of a plain `import` of `SupplyAdded`, which leaves out the lists that a deletion reads.

A project that has a record for each pair moves over in three steps:

1. Declare the link beside the former resource, under a new name.
2. Read the former records in a script and hand them to `bring`.
3. Remove the former resource once every page uses the link.

A record for each pair stays when one of its two records is deleted for good, and it keeps its values. A link goes with them.

## Point at one of several kinds

A field refers to records of one kind. A task about an order or a supplier gets a choice between the two, a field for each kind, and a section for each field. [`when`](#fill-in-a-field-only-while-it-is-in-use) asks for exactly the field that was chosen:

```ts tasks.ts
import * as Schema from 'effect/Schema';
import * as Admin from 'pilaster';
import { OrderRecord } from './orders.ts';
import { Records } from './records.ts';
import { SignedIn } from './session.ts';
import { SupplierRecord } from './suppliers.ts';

const Task = Schema.Struct({
	id: Schema.String,
	text: Schema.String.check(Schema.isNonEmpty()),
	about: Admin.Choice({ order: 'An order', supplier: 'A supplier' }),
	orderId: Schema.NullOr(Schema.String.pipe(Admin.refersTo(() => OrderRecord.schema))),
	supplierId: Schema.NullOr(Schema.String.pipe(Admin.refersTo(() => SupplierRecord.schema)))
});

export class TaskRecord extends Records.Aggregate('Task', {
	schema: Task,
	right: SignedIn,
	when: {
		orderId: { while: { about: ['order'] }, needed: true },
		supplierId: { while: { about: ['supplier'] }, needed: true }
	}
}) {}

export class Tasks extends Records.Resource('Tasks', {
	from: TaskRecord,
	right: SignedIn,
	title: 'text',
	filters: ['about', 'orderId', 'supplierId'],
	sections: {
		Order: {
			fields: ['orderId'],
			otherwise: 'The task is about a supplier.'
		},
		Supplier: {
			fields: ['supplierId'],
			otherwise: 'The task is about an order.'
		}
	}
}) {}
```

A person who changes a task from an order to a supplier chooses the supplier, and the save empties the order. Each kind keeps its own list of tasks with `lists`, its own filter and its own rights.

## Columns and page size

`list` is the start. A person changes the columns of a list with the button "Columns", and you declare nothing for it:

- The columns of `list` have a tick, and every other field of the record follows without one.
- The `title` always shows. When it is not in `list`, the first column does.
- A field that [`access`](rights.md) always hides from the person is not offered.
- A [number of a metric](dashboards.md#show-numbers-in-each-row) is a column with a tick.
- "Reset" brings the columns of `list` back.

The browser keeps what the person changed, for this person and this device. A column that you add to `list` later shows itself, and a field that you remove is forgotten. The page size stays too. The address of the second page and each later one holds its size, so a link opens the same rows for everybody.

A list on the page of a record has the columns of the start and no button.

In a [saved view](#views-that-a-person-saves) a change of the columns belongs to the view. It is gone when the person leaves the view, unless they save it.

### All rows on one page

"Rows per page" stands below the list, on a phone too, and has "All" as its last entry. The person then scrolls through every row, and the arrows between the pages are gone. The foot says which rows are in view and how many there are, such as "Rows 501 to 510 of 1,000".

- The list reads 100 rows at a time, where the person scrolls to. Each refresh reads the first 100 rows and up to 400 rows around the ones in view.
- A row that somebody adds or removes further up moves nothing on the screen.
- Home, End and the arrow keys reach each row from a link or a button in a row.
- The box in the head takes every row that matches.
- "All" goes up to 10,000 rows. In a longer list its place says "All, up to 10,000", and nobody can choose it. A search or a filter makes the list shorter.
- A list on the page of a record has no "All".

A `Records.Resource` needs nothing for it. An `Admin.Resource` with queries of your own offers "All" once its source has `listAt`. The query for a page then takes `Admin.After` and answers `before`. This is `deliveries.ts`:

```ts deliveries.ts
import * as Domain from '@alchemy.run/domain';
import * as Schema from 'effect/Schema';
import * as Admin from 'pilaster';
import { SignedIn } from './session.ts';

const Cursor = Schema.NullOr(Schema.String);

export class DeliveryPage extends Domain.Query('DeliveryPage', {
	middleware: [SignedIn],
	input: { search: Schema.String, take: Admin.PageSize, after: Admin.After },
	success: Schema.Struct({
		entries: Schema.Array(Schema.Struct({ id: Schema.String, day: Schema.String })),
		previous: Cursor,
		before: Cursor,
		next: Cursor
	})
}) {}

interface Asked {
	readonly search: string;
	readonly take: number;
}

export const pages = {
	list: ({ search, take }: Asked, cursor: string | null) => ({ search, take, after: cursor }),
	listAt: ({ search, take }: Asked, place: number | { readonly before: string }) => ({
		search,
		take,
		after: place
	})
};
```

Put both functions into the mapping that you give to `connect(api).source`. The query answers each `after` in the order of the list:

| `after`              | The page                                                      |
| -------------------- | ------------------------------------------------------------- |
| `null`               | the first rows                                                |
| a cursor             | the rows behind it                                            |
| a number             | the rows behind that many rows, so `5000` starts at row 5,001 |
| `{ before: cursor }` | the last rows in front of it, from the top to the bottom      |

`before` is the cursor of the first row of the page, and `null` when no row is in front of it. `page` of a `Table` from `pilaster/domain` answers all four. A `Table` folds the text of a search and splits it into words by itself. `Admin.folded('Müller')` gives `muller`, for names that your own code compares. The types refuse `listAt` when the query does not answer `before`. Without `listAt` the list has the sizes up to 100.

## Change a value in the list

`editInList` names the fields that a person changes in the list, without the form. This is `stock.ts`:

```ts stock.ts
import { Records } from './records.ts';
import { SignedIn } from './session.ts';
import { ProductRecord } from './shop.ts';

export class Stock extends Records.Resource('Stock', {
	from: ProductRecord,
	right: SignedIn,
	title: 'name',
	sorts: ['name', 'price'],
	list: ['name', 'price'],
	editInList: ['name', 'price']
}) {}
```

A person points at a value and presses the pencil, or goes to it with Tab and the arrow keys and presses Enter:

| Key                | What it does                                               |
| ------------------ | ---------------------------------------------------------- |
| Enter, Shift+Enter | saves, and opens the same value one row below or above     |
| Tab, Shift+Tab     | saves, and opens the next or the previous value of the row |
| Escape             | drops what the person typed                                |
| F2                 | opens the title, where Enter opens the page of the record  |

On a phone the pencil in the head of a column opens the values one after the other, and so does a long touch on a value.

- A save runs the update action of the resource. The rights, the checks and the history are those of the form, and so is ["Undo"](actions.md#take-back-a-change).
- A changed row keeps its place, also when it no longer fits the sort or the filter. The foot of the list says so and has a button for the new order.
- A value that the server refuses stays in its cell with the reason.
- When two people change one field of a record, the second one sees both values and chooses. An update action of your own needs a refusal with [`current`](actions.md) for this, or the list compares the value with the last one that it read.
- A person who may not change a record or a field sees a lock.
- The [lenses](lenses.md) of the resource and its lists on the page of another record have the same editors.

The fields are texts, numbers, amounts of money, yes or no, one choice, days and relations to one record. A field of another kind stops the start, and so does a field that the update action does not ask for.

## When two people change one record

Two people can have the form of one record open. The second save keeps both changes when each person changed other fields.

- When both changed one field, the second person reads at the field who was first. A button takes the value of the other person, and a save without a choice keeps their own.
- A field that the person left alone keeps the value of somebody else. When [`unique`](fields.md#several-fields-together) holds it together with a changed field and both move in the same moment, the form shows the new value and who set it, and the next save stores both changes.
- A [refusal of your own](actions.md) with `current` does the same in the form. The inputs that one refusal names in `at` belong together, such as the start and the end of a booking. Once the person changed one of them, all of them stay as the form shows them, and the button takes them all from the other person.

## Go back to an earlier state

Each entry in the history of a `Records.Aggregate` has the button "Go back to this", without a line of your own. A person who may change the record gets the values from right after that entry, beside the values of today. The newest entry has no button, and neither has an archived record. An `update` action of your own that needs an input the record does not hold, such as a reason, leaves all entries without the button.

- Every value that differs has a tick. A person clears the tick of a value that will stay as it is today.
- The question names each [secret](fields.md#a-secret) that will stay as it is today, and each one that the chosen values will empty with [`when`](#fill-in-a-field-only-while-it-is-in-use).
- The pencil opens the input of a value. A person corrects the old value there. A list of parts opens as one list of both days, and a file comes back as it was.
- One press on "Bring back 4 values" runs the update action of the resource. The rights, the checks and the history are those of the form.
- When a check of today refuses an old value, nothing changes. The person reads the reason at the value, and corrects it or goes on without it.
- When somebody else changes another field meanwhile, both changes stay. When it is a field with a tick, the person sees the new value and chooses. An update action of your own needs a refusal with [`current`](actions.md) for this, or the press replaces the other change without a question.
- A field that is [copied from another record](fields.md#copy-a-field-of-a-chosen-record) has no tick. When its reference comes back, the person reads "Drive will follow Machine, with the value of today."
- A record that is archived or deleted by now stays out, and so does each value that the person may not read or change. [The rights](rights.md#what-an-earlier-state-tells) say what the person reads about them.

## Filter a list

A filter holds a list of values. A record is in the list when it has one of them, and two filters narrow each other. The address of a list repeats the name of the field for each value:

| Address                              | The list has                                            |
| ------------------------------------ | ------------------------------------------------------- |
| `/orders?paid=false`                 | the orders to pay                                       |
| `/products?state=draft&state=onSale` | the products that are a draft or on sale                |
| `/orders?productId=p1&productId=p2`  | the orders of two products                              |
| `/orders?productId=p1&productId=`    | the orders of one product, and those without one        |
| `/orders?pieces=10..50`              | the orders of 10 to 50 pieces, both ends included       |
| `/orders?pieces=10..`                | the orders of 10 pieces or more                         |
| `/orders?at=last+7+days`             | the orders of the last seven days                       |
| `/orders?at=this+month`              | the orders since the first of this month                |
| `/orders?at=2026-12-01..2026-12-24`  | the orders of 1 to 24 December                          |
| `/products?note=50+%25+off`          | the products whose note contains "50 % off"             |
| `/products?note=`                    | the products without a note                             |
| `/products?note=..`                  | the products with a note                                |
| `/orders?customerId=..`              | the orders that have a customer                         |
| `/products?tags=oak&tags=`           | the products with the tag "oak", and those without tags |

The schema of the field decides what its filter takes:

| Field                           | In the address                                                          | In your code                                                                                                                      |
| ------------------------------- | ----------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| a number                        | `10..50`, `10..` or `..50`                                              | `{ from: 10, to: 50 }`, or one of the two                                                                                         |
| a day                           | `2026-12-01..2026-12-24`                                                | `{ from: '2026-12-01', to: '2026-12-24' }`                                                                                        |
| a time                          | a span of days, or `last 7 days`, `this month`, `upcoming` and the like | the same span or word in a metric, `{ from, to }` in milliseconds or `{ during: 'this month', zone: 'Europe/Berlin' }` in a query |
| a text                          | `50 % off`                                                              | `{ contains: '50 % off' }`                                                                                                        |
| a choice, yes or no, a relation | the value                                                               | the value                                                                                                                         |
| several choices, tags           | one of the values                                                       | the same value, and a record fits when it has one of them                                                                         |
| a country                       | its code, such as `DE`                                                  | the same code                                                                                                                     |

A filter looks for the whole text, in upper and lower case, with and without accents. The days of a time begin and end in the zone of the person who reads the list. So do `today`, `yesterday`, `this week` from Monday on, `this month`, `this quarter` and `this year`. Each of them ends now, and `yesterday` ends at midnight. The [link of a trend](dashboards.md#draw-a-trend) has `today and the 6 days before`, or the 29, 89 or 364 days before. These words end now as well. The menu of the filter shows their days as "From" and "To". The browser sends its zone with the word, and the server refuses a zone that it does not know. A run and an export keep the zone they started with. A saved or shared view keeps the word alone, so each person reads it in their own zone.

An empty value asks for the records without a value, and `..` for those with one. In your code they are `null` and `{ not: null }`. Both work for a field that can be `null`, a text that can be empty, several choices, tags and a list of relations. A list of relations has a value when the person sees one of its records.

A text that is exactly `..` stands in the address with a space in front. An `id` or a tag named `..` cannot be the only value of a filter in an address, and an optional choice with this name stops the start. When a value does not fit the field, the list opens without this filter.

Up to three `filters` stand above the list. From four on, one button "Filter" offers them all, and the key `F` presses it outside of a field. Each filter that is set stands beside it with its words, such as "Pieces: 10 to 50". A press on the words changes the filter, and the `×` removes it. Back in the browser takes back one filter at a time.

A relation or a field with tags in `filters` needs the query `choices`, which `Records.Resource` brings. Without an entry in `filters`, the menu of a row still has "Only Desk lamp", which limits the list to this product. An `id` that the person cannot see finds nothing.

`filterGroups` puts several filters by yes or no behind one word:

```ts parcels.ts
import * as Schema from 'effect/Schema';
import { Records } from './records.ts';
import { SignedIn } from './session.ts';

const Parcel = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	fragile: Schema.Boolean,
	oversized: Schema.Boolean
});

export class ParcelRecord extends Records.Aggregate('Parcel', {
	schema: Parcel,
	right: SignedIn
}) {}

export class Parcels extends Records.Resource('Parcels', {
	from: ParcelRecord,
	right: SignedIn,
	title: 'name',
	filters: ['fragile', 'oversized'],
	filterGroups: { Delivery: ['fragile', 'oversized'] }
}) {}
```

A person opens "Delivery" and picks "Any", "Yes" or "No" for each field. The filter then says "Delivery: Fragile, not oversized". The address and the queries stay as they are without the group, such as `/parcels?fragile=true&oversized=false`. A field that is hidden from a person is absent from the group.

A query of your own takes the same lists. `Admin.filterOf` is the input for one filter, and `oneOf` turns the lists into the selection for the table. This is `order-count.ts`:

```ts order-count.ts
import * as Domain from '@alchemy.run/domain';
import * as Schema from 'effect/Schema';
import * as Admin from 'pilaster';
import { oneOf, type Table } from 'pilaster/domain';
import { OrderRecord } from './orders.ts';

const { productId, paid, pieces } = OrderRecord.schema.fields;
const filters = Schema.Struct({
	productId: Admin.filterOf(productId),
	paid: Admin.filterOf(paid),
	pieces: Admin.filterOf(pieces)
});

export class OrderCount extends Domain.Query('OrderCount', {
	input: filters.fields,
	success: Schema.Int
}) {}

export const count = (orders: Table<typeof OrderRecord.schema.Type>, asked: typeof filters.Type) =>
	orders.count(oneOf(asked));
```

`count` with `{ productId: ['p1', 'p2'], pieces: [{ from: 10 }] }` counts the orders of both products with 10 pieces or more. With the time of now as its second argument, `oneOf(asked, now)` also reads `last 7 days`, `{ during: 'today', zone }` and the like. For a sum or a trend over a query of your own, see [Dashboards](dashboards.md#a-resource-with-queries-of-your-own).

## A filter with a condition of your own

`Records.Filter` declares a filter whose choices are conditions, such as the loans that are overdue. This is `loans.ts`:

```ts loans.ts
import * as Schema from 'effect/Schema';
import { Records } from './records.ts';
import { SignedIn } from './session.ts';

const Loan = Schema.Struct({
	id: Schema.String,
	item: Schema.String,
	holder: Schema.String,
	returned: Schema.Boolean,
	due: Schema.Number.annotate({ title: 'Due at', admin: { kind: 'dateTime' } })
});

export class LoanRecord extends Records.Aggregate('Loan', { schema: Loan, right: SignedIn }) {}

class Return extends Records.Filter('Return', {
	from: LoanRecord,
	choices: {
		overdue: {
			title: 'Overdue',
			where: ({ now }) => ({ returned: false, due: { lt: now } })
		},
		soon: {
			title: 'Due within a day',
			where: ({ now }) => ({ returned: false, due: { gte: now, lt: now + 86_400_000 } })
		}
	}
}) {}

class Holder extends Records.Filter('Holder', {
	from: LoanRecord,
	title: 'Lent to',
	choices: { me: { title: 'You', where: ({ person }) => ({ holder: person.name }) } }
}) {}

export class Loans extends Records.Resource('Loans', {
	from: LoanRecord,
	right: SignedIn,
	title: 'item',
	filters: ['returned', Return, Holder]
}) {}
```

`where` gets the person who asks and the time of the server in milliseconds, as in a [lens](lenses.md). The types check it against the schema. `title` is the word above the choices, and without it the name of the filter stands there.

The name of the filter and the name of the choice stand in the address, such as `/loans?Return=overdue`. The list, the count, an export, a run on everything, a saved view, a [metric](dashboards.md#options-of-a-metric) and a lens take the filter as they take a field. Two choices find the records of either, and a second filter narrows them.

- A person has the filter when they may open the records and `access` hides no field of any of its conditions from them. One hidden field closes the whole filter, and the server refuses its name with `FieldUnseen`.
- Archived records are left out. A choice whose `where` names `archived` decides for itself, and a choice beside it still finds none of them. The list shows no "Active" and "Archived" while such a choice is set. A [lens](lenses.md#options) keeps its own rule.
- `open` and `filterGroups` take fields alone.
- A new title changes the words. A choice that you remove opens an address without the filter, and a saved view keeps its other choices and says that one is gone. A waiting run on this choice stops and says that its list or one of its filters is no longer there for you.
- A new condition under an old name changes saved views and waiting runs with it. Give it a new name when it means something else.

The start stops when a filter has no choice or the name of a field, of a group or of a part of the address, such as `page`.

### Ask the records that name this one

With `has`, a condition asks for other records, such as the rooms with a repair still to do. This is `rooms.ts`:

```ts rooms.ts
import * as Schema from 'effect/Schema';
import * as Admin from 'pilaster';
import { Records } from './records.ts';
import { SignedIn } from './session.ts';

const Room = Schema.Struct({ id: Schema.String, name: Schema.String });

export class RoomRecord extends Records.Aggregate('Room', {
	schema: Room,
	right: SignedIn
}) {}

const Repair = Schema.Struct({
	id: Schema.String,
	title: Schema.String,
	roomId: Schema.String.pipe(Admin.refersTo(() => RoomRecord.schema)),
	urgent: Schema.Boolean
});

export class RepairRecord extends Records.Aggregate('Repair', {
	schema: Repair,
	right: SignedIn
}) {}

class RoomRepairs extends Records.Filter('Repairs', {
	from: RoomRecord,
	has: {
		repair: { of: () => RepairRecord, through: 'roomId' },
		urgent: { of: () => RepairRecord, through: 'roomId', where: () => ({ urgent: true }) }
	},
	choices: {
		urgent: { title: 'Urgent', where: () => ({ urgent: true }) },
		open: { title: 'Still to do', where: () => ({ repair: true }) },
		none: { title: 'None', where: () => ({ repair: false }) }
	}
}) {}

export class Rooms extends Records.Resource('Rooms', {
	from: RoomRecord,
	right: SignedIn,
	title: 'name',
	filters: [RoomRepairs]
}) {}

export class Repairs extends Records.Resource('Repairs', {
	from: RepairRecord,
	right: SignedIn,
	title: 'title'
}) {}
```

`of` is the aggregate of the other records, or a [link](#link-two-records). `through` is its field with the reference to this record. Its own `where` narrows the other records, with the person and the time, and may be left out. In the `where` of a choice the name of the condition is `true` when at least one such record is there. A [lens](lenses.md#options) takes `has` in the same way.

- The other records count as [this person sees them](rights.md#which-records-a-person-sees). A link counts when the person sees both of its records.
- A person has the filter when they may list and open the other records and may see `through` and each field of the inner `where`. For a link they may also open the records at its other end.
- Archived records are left out, unless the inner `where` names `archived`.
- The list, its number and an export wait until the other tables have the last save. A save of a repair in this tab brings the open list of rooms up to date.
- A field with a list of references cannot be `through`. [Limits](limits.md#filters-over-other-records) names how long large tables take.

## How many records wait

`waits` names the records that ask for work. The menu then says how many there are, such as "Lost items 7". This is `lost-items.ts`:

```ts lost-items.ts
import * as Schema from 'effect/Schema';
import { Records } from './records.ts';
import { SignedIn } from './session.ts';

const LostItem = Schema.Struct({
	id: Schema.String,
	code: Schema.String,
	handedOut: Schema.Boolean
});

export class LostItemRecord extends Records.Aggregate('LostItem', {
	schema: LostItem,
	right: SignedIn
}) {}

export class LostItems extends Records.Resource('LostItems', {
	from: LostItemRecord,
	right: SignedIn,
	title: 'code',
	waits: { handedOut: false }
}) {}
```

Archived records are left out. A number for a rule with a time or with the person needs a [lens](lenses.md#how-many-records-wait), which also says where the numbers stand.

The number counts the records that a person sees. A person has no number when they may not read the list, or when `access` may hide a field of `waits` from them.

An `Admin.Resource` with queries of its own takes the values of fields in `filters`, such as `waits: { status: 'requested' }`. The page then asks the query `total` with this filter every 30 seconds. A field whose filter takes a span or a part of a text, such as a time or a note, stops the start. Count its records with a [lens](lenses.md#rows-of-your-own-queries).

## Export a list

`exports` takes the right that a person needs to save a list as a CSV file. This is `prices.ts`:

```ts prices.ts
import { Records } from './records.ts';
import { SignedIn } from './session.ts';
import { ProductRecord } from './shop.ts';

export class Prices extends Records.Resource('Prices', {
	from: ProductRecord,
	right: SignedIn,
	title: 'name',
	sorts: ['name', 'price'],
	list: ['name', 'price'],
	exports: SignedIn
}) {}
```

The button "Export" stands above the list, above each of its [lenses](lenses.md) and above the list on the page of another record. The file has the rows of the search and the filters, the columns that the person sees and the order of the list. [Rights](rights.md#who-may-export) says who gets which rows.

The browser reads 1,000 rows at a time and writes the file. The person goes on in the admin meanwhile, and the header shows how far it is. The export ends without a file when they close the tab. One export runs at a time in a tab, and it has at most 100,000 rows.

After a deploy with a higher [`version`](storage.md#change-a-schema), the new table fills from all events. Until it is full, the server refuses each page with `ListFilling`, and the export ends without a file: "Stopped, because its list is not complete yet after an update. No file was saved." The same holds while the table of a reference fills whose names the file shows, and while the table fills whose records a [number in each row](dashboards.md#show-numbers-in-each-row) counts. An export that began before the deploy ends the same way.

A resource with [`imports`](import.md) also gets the column "ID" in front, which finds each record again when the file comes back.

A value stands in the file as a spreadsheet reads it:

| Value                                                                 | In the file                                                              |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| a number, an amount or a length                                       | the number alone: `1234.5`, or `1234,5` where the browser writes a comma |
| a [number from other records](dashboards.md#show-numbers-in-each-row) | the number or the sum alone, `Yes` or `No` with `as: 'boolean'`          |
| a day, a time, a time of day                                          | `2026-12-27`, `2026-12-27 14:02`, `14:02`, by the clock of the browser   |
| a Markdown text                                                       | the text as it is stored                                                 |
| an [address](fields.md#addresses-slugs-code-countries-and-money)      | five columns, from "Address, Street and number" to "Address, Country"    |
| a [file](files.md)                                                    | its name                                                                 |
| every other value                                                     | the text of the list                                                     |

- A row has the values of the moment that it was read. A record that is added, changed or archived meanwhile moves no other row.
- A [cell of your own](#change-a-cell-or-a-page) is a drawing, and the file has the value of its field.
- A [metric with a `period`](dashboards.md#show-numbers-in-each-row) draws its seven days in the list. The file leaves the column out.
- A [number from other records](dashboards.md#show-numbers-in-each-row) counts what the person sees, by the same rights as in the list.
- A text that a spreadsheet would run as a formula gets a `'` in front. The [import](import.md) takes it away again.
- A lens with [rows of your own queries](lenses.md#rows-of-your-own-queries) has no export.

The columns are divided by `;` in a browser that writes 1.5 as `1,5`, and by `,` in every other one. A spreadsheet goes by the language of the computer. When the two differ, each row stands in one column, a number is read as a text, and a text such as `x;=1+1` can become a formula. Open the file with "From Text/CSV" in the menu "Data" of Excel then, and choose the sign there. LibreOffice asks for it each time.

## Search over all resources

The header of every page has a search over the whole admin. A person finds pages, actions and the records of every resource that has `search`, and only what their rights allow. A person who types several words finds the records that hold all of them, in any order and in any field of `search`, and from nine words on the search looks for the whole text. Up to three records of each resource are shown, with a link to the list of all matches. A record whose title begins with the text stands first, and one that holds the words apart stands last. Each search goes by the letters without case and accents, so `muller` finds "Müller", and `strasse` finds "Straße".

Beside the title a row shows three short fields, such as a name, a number or a date, and the first field of `detail` that is a badge. The [`subtitle`](#tell-two-records-of-one-name-apart) stands first, and the columns of `list` follow. A text that matches in another field of `search` is shown too.

| Key                        | What it does                                             |
| -------------------------- | -------------------------------------------------------- |
| `Ctrl K`, on a Mac `Cmd K` | opens the search, also from a form                       |
| `/`                        | goes to the search of the list, or opens this one        |
| `Enter`                    | opens the marked row, `Ctrl Enter` opens it in a new tab |
| `Esc`                      | closes the search, and the page is as it was             |
| `?`                        | shows all keys                                           |

The list behind `?` has a switch that turns off `/`, `?`, `F`, `C` and every other key with one letter. A person also finds this list as "Keys" in the menu under their name.

The search asks the query `PilasterSearch`, which `Records.all` adds. Your own code can ask it too, and [Run a script](import.md#run-a-script) shows how it connects. This is `find-lamp.ts`:

```ts find-lamp.ts
import * as Effect from 'effect/Effect';
import { ShopApi } from './panel.ts';

export const findLamp = Effect.gen(function* () {
	const shop = yield* ShopApi.Client;
	const { groups, unanswered } = yield* shop.PilasterSearch({ term: 'lamp', only: null });
	return { found: groups.map(({ resource, count }) => `${resource}: ${count}`), unanswered };
});
```

A resource [with queries of your own](dashboards.md#a-resource-with-queries-of-your-own) is not in this answer. The admin asks its own list, and your code can do the same.

The text needs two letters. Archived records stay out, as in a list without the filter for them.

A resource gets one second. One that needs longer or fails is named in `unanswered`, and the answer has the records of the others. `only` takes its name and asks it alone, with five seconds.

All searches of a server together use seven connections to Postgres at most. The pool of `@effect/sql-pg` has ten, so give it more than seven when you set `maxConnections`.

`inSearch: false` keeps a resource out, such as a log that nobody looks through. Its own list keeps its search.

## Views that a person saves

Once a person types a search, sets a filter, sorts a list or changes its columns, "Save view" stands at the right end of the filters. The view gets a name, and it keeps the search, the filters, the sort and the columns. It then stands in the menu below its list, and the one search finds it by its name. You declare nothing for it.

- The server keeps the views of a person beside the pins, so each device has them. Another device shows a change within 30 seconds, a phone once its menu opens.
- After a change of the list, "Save" changes the view, "Save as new" makes another one, and "Reset" goes back to the view. A dot marks each filter that differs from the view.
- "View" renames the view or removes it. "Undo" brings a removed view back.
- The address of a view holds its filters as well. Another person who opens it gets the filtered list without the name of the view.
- A view of a list that a person may no longer open is out of the menu and the search. It comes back with the right.
- A filter that the project removed, or that [`access`](rights.md) hides from the person by now, is left out, and a line above the list says so. "Save" keeps the filter of a hidden field and drops the one of a removed field.
- A list with [`inMenu: false`](#options) has its views in the one search alone.

A person has at most 200 views. Lists on the page of a record save none.

A view needs the server of `connect`, and your model needs all parts of `Records.all`, as for the [pins](pages.md#a-menu-of-more-than-12-lists).

## Views that a team shares

A person who may change the records of a list can share a view of it. "Save view" then has a box "For everybody who can open Orders", and "View" has "For everybody" for a view that stands already. The view comes to everybody who may open the list, within 30 seconds, with an icon in the menu and the name of the person who saved it last.

- Everybody with the right changes, renames and removes a shared view, also one that somebody else saved. "Only for me" takes it away from the team and keeps it for this person.
- Everybody else opens the view, reads who can change it, and saves a changed list as a view of their own.
- When two people changed different parts of a view, the second save keeps both. When both changed the same filter, the second person sees both values and picks. Nothing is replaced before that.
- "Undo" brings a removed view back to everybody.
- When [`access`](rights.md) hides a filter, the sort or a column of the view from a person, they get the view without it. A line above the list names a hidden filter. This person cannot change the view.
- A shared view keeps the columns of fields. The columns of [trends](dashboards.md#draw-a-trend) stay the choice of each person.

Your own code sends `PilasterShareViews` and reads the views with `PilasterPulse`. When the views take longer than 2 seconds, the answer comes without `team`.

`sharesViews` names another right. `sharesViews: false` closes the list for shared views: the ones that stand reach nobody, and they come back when the word goes. A resource whose aggregate you wrote by hand shares views only with a right in `sharesViews`.

```ts office.ts
import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as RpcMiddleware from 'effect/rpc/RpcMiddleware';
import * as Schema from 'effect/Schema';
import { Records } from './records.ts';
import { SignedIn, type CurrentPerson } from './session.ts';

export class NotAllowed extends Schema.TaggedError<NotAllowed>()('NotAllowed', {}) {}

export class MayCurate extends RpcMiddleware.Service<MayCurate, { requires: CurrentPerson }>()(
	'MayCurate',
	{ error: NotAllowed }
) {}

const Order = Schema.Struct({ id: Schema.String, number: Schema.String, city: Schema.String });

export class OrderRecord extends Records.Aggregate('Order', {
	schema: Order,
	right: SignedIn
}) {}

export class Orders extends Records.Resource('Orders', {
	from: OrderRecord,
	right: SignedIn,
	title: 'number',
	filters: ['city'],
	sharesViews: MayCurate
}) {}

export const resources = Records.all(Orders);
export class Office extends Domain.Model('Office', resources) {}
export class OfficeApi extends Domain.Api('OfficeApi', { model: Office }) {}

export const shareBerlin = Effect.gen(function* () {
	const client = yield* OfficeApi.Client;
	yield* client.PilasterShareViews({
		change: {
			_tag: 'KeepView',
			view: {
				id: crypto.randomUUID(),
				name: 'Berlin',
				resource: 'Orders',
				search: '',
				filters: { city: [{ contains: 'Berlin' }] },
				sort: { by: 'id', descending: true },
				columns: ['number', 'city']
			},
			replaces: null
		}
	});
	const { team } = yield* client.PilasterPulse({ desk: null, team: null });
	return team?.views ?? [];
});
```

A view of a [lens](lenses.md) has its name in `lens`. Only people who may use the lens get this view.

**Changing one.** `replaces` is the `version` of the view that the person read last, and `null` for a new view. `DropView` removes a view for everybody. When somebody else saved it meanwhile, the server refuses with `PilasterViewChanged`, which has the view as it stands now, the name of this person and the time.

**What a person gets whose rights hide a part.** The server leaves the part out. `closedFilters` names the fields of such filters without their values. The view of this person has `mayChange: false`, and the server refuses each change and the removal with `PilasterViewClosed`. Otherwise their save would drop the hidden part for everybody.

**What the project removed.** A view with a filter, a sort or a column that the list no longer has comes without it, and `hasGoneParts` is `true`. The views of a list or a lens that is gone reach nobody, and they come back with it. Remove them for good on the server:

```ts old-views.ts
import { Records } from './records.ts';

export const forgetOldViews = Records.Team.forget(({ resource }) => resource === 'Offers');
```

`Records.Team.forget` asks no right. It removes each shared view that passes your test, and answers how many. The test reads the `id`, `name`, `resource`, `lens`, `search` and `filters` of the view, and in `savedBy` the name of the person who saved it last. The text of these views is out of the database when it answers.

A panel holds at most 200 shared views, without those of a list or a lens that is gone or closed. [Storage](storage.md#where-shared-views-stand) says where they stand, and [Rights](rights.md#when-a-person-leaves) what happens when a person leaves.

## Group the fields

A section has a title and its fields. The text in `otherwise` stands in place of the fields while none of them is in use. [`when` on the aggregate](#fill-in-a-field-only-while-it-is-in-use) says when a field is used. A form with such a text, or with two sections, fills a page. With `shape` set to `panel` or `dialog`, the form shows the sections with such a text alone.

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
	right: SignedIn,
	when: {
		price: { while: { tickets: ['sold'] }, needed: true },
		seats: { while: { tickets: ['sold'] } }
	}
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

A resource by hand has no `when` on an aggregate, so its section takes one: `when: { bookable: [true] }` closes the inputs of the section for any other value, and the page folds the values away. This holds in the form and on the page alone, and the values stay.

## Fill in a field only while it is in use

`when` on the aggregate says while which value of another field a field is used. A free event has no price, and an event for sale needs one:

```ts fairs.ts
import * as Schema from 'effect/Schema';
import * as Admin from 'pilaster';
import { Records } from './records.ts';
import { SignedIn } from './session.ts';

const Fair = Schema.Struct({
	id: Schema.String,
	name: Schema.String.check(Schema.isNonEmpty()),
	tickets: Admin.Choice({ free: 'Free', sold: 'For sale' }),
	price: Schema.NullOr(Schema.Int),
	seats: Schema.NullOr(Schema.Int)
});

export class FairRecord extends Records.Aggregate('Fair', {
	schema: Fair,
	right: SignedIn,
	when: {
		price: { while: { tickets: ['sold'] }, needed: true },
		seats: { while: { tickets: ['sold'] } }
	}
}) {}
```

- `while` names the fields that decide and their values. A field that decides is a choice or a yes or no. With several of them, each one has to fit.
- `needed` asks for a value while the field is in use. The server refuses an event for sale without a price, and the price says "Enter a price."
- A field out of use is empty. The server refuses a value for it, and the field says "Leave this empty. It is only used while Tickets is For sale."
- `else` names a fixed value to hold instead, such as `place: { while: { kind: ['trip'] }, else: 'house' }`. A person who turns a trip into a lesson gives it the place "In the house", and another place is refused with "Leave this at In the house. It is only used while Kind is A trip." When the lesson becomes a trip again, the place starts as "In the house", so `needed` does not ask for one. A new trip needs its own place even without `needed`, unless the schema of the field takes `null` or has a default.
- When a person sets the tickets to "Free", the server empties the price and the seats in the same change. When somebody else changed the price meanwhile, the person is asked first.
- A field that decides can wait for another field itself. The server follows the whole chain, and the fixed value of a field decides like any other.
- A record from before the word keeps its values until somebody changes a field that decides about them. Archive and restore ask nothing. After such a change, the way back to these values is refused at the field out of use, with "Undo", with "Go back to this" and for a link that a person adds again.
- A text of nothing but spaces counts as empty.

In the admin panel, a field out of use is absent:

- A form shows the price as soon as a person chooses "For sale", with what they typed before. When they choose "Free", the form says "Was For sale. Saving will empty Price and Seats."
- With `else`, the form names the value: "Was A trip. Saving will set Place to In the house." When a lesson becomes a trip again, the form shows the place, with "In the house" chosen.
- The page of a record leaves out a field that is out of use and empty. It still shows a fixed value from `else` and a value from before the word.
- In a list, the cell of such a field says "Only used while Tickets is For sale."
- A person who may change the tickets but not the price reads before the save that they cannot choose "Free" while the event has a price.

A form, an [import](import.md), an [agent](agents.md), a script and a run on many records meet the same rule. A command of your own on this aggregate needs `RecordUnfit` in its `rejects`. The answer of a change names the fields that followed in `changed`, for a person who may open the record.

The start of the server refuses a field whose schema takes no empty value, so give it `Schema.NullOr(...)` or an `else`. It refuses an `else` that the schema of the field refuses, and one for a reference, a file, a secret or a list of parts. It also refuses a list of references, because the change would drop records that the person may not see. A [link](#link-two-records) takes `when` too, for each field but its two ends. [Rights](rights.md#which-fields-a-person-sees) says what the rule does with fields that are hidden or closed.

## Suggest a first value

`suggests` on the resource fills in an input that is still empty. The price of a bike stands on its kind, so a new ride starts with it, and the end follows the start:

```ts rides.ts
import * as Schema from 'effect/Schema';
import * as Admin from 'pilaster';
import { Records } from './records.ts';
import { SignedIn } from './session.ts';

const HOUR = 3_600_000;
const Time = Schema.Int.annotate({ admin: { kind: 'dateTime' } });

const Kind = Schema.Struct({
	id: Schema.String,
	name: Schema.String.check(Schema.isNonEmpty()),
	price: Schema.Int
});

export class KindRecord extends Records.Aggregate('Kind', {
	schema: Kind,
	right: SignedIn
}) {}

export class Kinds extends Records.Resource('Kinds', {
	from: KindRecord,
	right: SignedIn,
	title: 'name'
}) {}

const Ride = Schema.Struct({
	id: Schema.String,
	name: Schema.String.check(Schema.isNonEmpty()),
	kindId: Schema.String.pipe(Admin.refersTo(() => KindRecord.schema)),
	price: Schema.Int,
	start: Time,
	end: Time
});

export class RideRecord extends Records.Aggregate('Ride', {
	schema: Ride,
	right: SignedIn
}) {}

export class Rides extends Records.Resource('Rides', {
	from: RideRecord,
	right: SignedIn,
	title: 'name',
	suggests: {
		price: 'kindId.price',
		end: ({ start }) => (start === undefined ? undefined : start + HOUR)
	}
}) {}
```

- A path such as `'kindId.price'` names a field of the record that a person chooses. The form asks the server once after the choice, and a save waits for the answer. When the answer fails, the save goes on without a suggestion.
- A function gets every value that the person sees in the form, also a read-only one and one that the server [copies](fields.md#copy-a-field-of-a-chosen-record), and never a hidden one. Each of them can be missing. It runs after the paths, so it can count with a price that the kind has brought. It runs again when one of its values changes, also when a field goes out of use, a choice no longer fits or somebody else saves. When it answers `undefined`, its suggestion goes away. Two functions that read each other stop after as many rounds as the form has inputs. On a [link](#link-two-records) it gets no value for the two ends. With three languages or more, a function can fill in texts that stand behind the switch.
- Another kind replaces the price of the first one. What a person has typed stays, and so does a stored value in "Edit". An emptied kind leaves the price as it is.
- A form for a new record that starts with values fills in the others when it opens: from the page of a kind, from a time in the calendar or as a [copy](#copy-a-record). "Edit" leaves an empty field empty until a value changes.
- A field that [comes into use](#fill-in-a-field-only-while-it-is-in-use) gets its suggestion at that moment.
- A suggestion is a help in the form alone. An [import](import.md), an [agent](agents.md) and a script send their own values. [`derives`](fields.md#copy-a-field-of-a-chosen-record) makes a copy that nobody can change.
- The server sends the value only to a person who may see the chosen record, may choose it in a form and may set the field. It leaves out a value that the schema of the field refuses.

`suggests` reaches the forms that are made from the schema: "Create", "Edit", and "Add" of a link. An action of your own has its [own `suggests`](actions.md#offer-it-on-a-record), with functions. A yes or no is never empty, so it needs `Schema.NullOr(Schema.Boolean)`. The start of the server refuses a field with a default too, unless the default is empty. It also refuses a path to a field of another kind, unit or currency, to one with the rule `hidden`, and to a [secret](fields.md#a-secret), a reference, a file or a list. It refuses a secret as the field to fill in, too, because the form would show the value. It refuses a path over an end of a link, because one "Add" can take several records there.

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

`h` makes HTML, as in `effect/ui/html`: a tag, then `class`, `attrs` and `children`. The classes of Tailwind work. A cell gets the `value`, the whole `record`, the `label` of a related record and the time in `now`. `pilaster/shadcn` has the parts of the admin for your own components, such as `Button`, `Input`, `Field`, the icons and [a list that a person sorts](pages.md#a-list-that-a-person-sorts). `FilterButton` and `FilterChip` are the button and the words of a filter, and `Kbd` shows a key.

### Files in a component of your own

`FileDrop` is a field that takes files: a person chooses, drops or pastes them, and takes a photo on a phone. `FileRow` shows one file.

```ts pictures.ts
import * as ByteSize from 'effect/ByteSize';
import type { Html } from 'effect/ui/html';
import { Field, FileDrop, FileRow, type ChosenFiles, type FileState } from 'pilaster/shadcn';

interface Picture<Msg> {
	readonly id: string;
	readonly file: File;
	readonly state: FileState<Msg>;
	readonly onRemove: Msg;
}

export const Pictures = <Msg>(
	h: Html.H<Msg>,
	pictures: readonly Picture<Msg>[],
	onChoose: (chosen: ChosenFiles) => Msg
) =>
	Field(
		h,
		{ id: 'pictures', label: 'Pictures', isGroup: true },
		FileDrop(h, {
			id: 'pictures',
			noun: 'pictures',
			accept: ['image/jpeg', 'image/png'],
			maxSize: ByteSize.megabytes(5),
			most: 12,
			count: pictures.length,
			rows:
				pictures.length === 0
					? undefined
					: () => [
							h.ul.children(
								pictures.map(({ id, file, state, onRemove }) =>
									FileRow(h, {
										look: 'gallery',
										name: file.name,
										type: file.type,
										size: file.size,
										picture: { file },
										state,
										onRemove
									}).key(id)
								)
							)
						],
			onChoose
		})
	);
```

`onChoose` gets the files that fit in `files`, in the order in which the person chose them. The others are in `refused`, each with a sentence for the person. A field takes one file without `most`, and any file without `accept`.

Your component keeps the list, gives each file an `id` and sends the files. Two photos of a phone can have the same name. `state` of a row is `Waiting`, `Sending`, `Failed`, `Refused`, `There` or `Removed`. A row draws the picture of a JPG, PNG, WebP, GIF or AVIF, and an icon for every other type.

The limits help the person in the browser. Check the type and the size on your server too.
