# Lenses

A lens is a second list of the same records for one task, such as the orders that are late. It has columns, an order, filters and actions of its own. It stands under its resource in the menu.

A lens can also have [rows of its own](#rows-of-your-own-queries), such as one row for each request with the room that it asks for.

## Declare a lens

`Records.Lens` names what differs from the resource, and `lenses` puts it there. This is `invoices.ts`:

```ts invoices.ts
import * as Schema from 'effect/Schema';
import { Records } from './records.ts';
import { SignedIn } from './session.ts';

const Invoice = Schema.Struct({
	id: Schema.String,
	number: Schema.String.check(Schema.isNonEmpty()),
	total: Schema.Int,
	paid: Schema.Boolean,
	due: Schema.Number.annotate({ title: 'Due at', admin: { kind: 'dateTime' } })
});

export class InvoiceRecord extends Records.Aggregate('Invoice', {
	schema: Invoice,
	right: SignedIn
}) {}

class Late extends Records.Lens('Late', {
	from: InvoiceRecord,
	title: 'Late invoices',
	help: 'The day to pay has passed.',
	where: ({ now }) => ({ paid: false, due: { lt: now } }),
	list: ['number', 'due', 'total'],
	sort: { by: 'due' },
	filters: ['total'],
	waits: true
}) {}

class ArchivedByMe extends Records.Lens('ArchivedByMe', {
	from: InvoiceRecord,
	title: 'Archived by me',
	where: ({ person }) => ({ archived: true, archivedBy: person.name }),
	list: ['number', 'archivedAt'],
	sort: { by: 'archivedAt', descending: true }
}) {}

export class Invoices extends Records.Resource('Invoices', {
	from: InvoiceRecord,
	right: SignedIn,
	title: 'number',
	search: ['number'],
	filters: ['paid', 'total'],
	sorts: ['number', 'due'],
	lenses: [Late, ArchivedByMe]
}) {}
```

`where` gets the person who asks and the time of the server, in milliseconds. The types check it against the schema. `state: { in: ['booked', 'here'] }` asks for one of several values, in each `where` and in [`sees`](rights.md#which-records-a-person-sees) too. The rows, the count, the numbers and a run on everything use the same `where`.

`archivedBy` holds the name of a person, so two people with one name share the lens `ArchivedByMe`.

A field that holds a day, such as a `dueOn` of `2027-01-05`, needs the day in the zone of your project. The server may run in another one:

```ts day.ts
const format = new Intl.DateTimeFormat('sv', { timeZone: 'Europe/Berlin', dateStyle: 'short' });

export const dayOf = (at: number) => format.format(at);
```

The lens then says `where: ({ now }) => ({ dueOn: { lt: dayOf(now) } })`.

## Options

`from` and `where` are required.

| Option    | What it sets                                                                                 | Without it                     |
| --------- | -------------------------------------------------------------------------------------------- | ------------------------------ |
| `from`    | the aggregate of the resource                                                                |                                |
| `where`   | the records of the lens                                                                      |                                |
| `has`     | conditions over [other records](resources.md#ask-the-records-that-name-this-one) for `where` | none                           |
| `title`   | the heading and the entry in the menu                                                        | made from the name of the lens |
| `help`    | a line under the heading                                                                     | the link to all records alone  |
| `right`   | a [right](rights.md) beside the one of the resource                                          | the right of the resource      |
| `list`    | the columns                                                                                  | the columns of the resource    |
| `sort`    | the order at the start, and after the third click                                            | the `sort` of the resource     |
| `filters` | the fields with a [filter](resources.md#filter-a-list)                                       | no filter                      |
| `actions` | some of the [actions](actions.md) of the resource                                            | every action on a record       |
| `waits`   | `true` shows [how many records wait](#how-many-records-wait)                                 | no number                      |

A column with a [number of a metric](dashboards.md#show-numbers-in-each-row) stands in the lenses of a resource too. A person hides it in each list with the button "Columns".

The search, the page of a record and its form are those of the resource. A lens has no button for a new record.

Archived records are left out until `where` names `archived`. With `archived` in `filters`, a lens has the links "Active" and "Archived" with their numbers, as a [list](actions.md#restore-an-archived-record) does. `sort` then holds for "Active", and "Archived" starts with the last archived record.

`filters` also takes a [filter with a condition of your own](resources.md#a-filter-with-a-condition-of-your-own) that the resource has in its `filters`. The lens keeps its own rule about archived records: a choice that names `archived` finds none in a lens that leaves them out.

`sort` and `filters` may name a field that the resource has neither in `sorts` nor in `filters`. The table stays as it is, and `version` too. A caller of the Api may then sort the whole list by the field of `sort` as well. This holds for each person who may see the field, also when the lens is absent for them.

A lens without `sort` starts in the `sort` of its resource. Without that one, or when it is hidden from the person, the lens starts in the first order of `sorts` that they may see. When `access` may hide each of them, the start stops and asks for a sort that everybody may see.

## How many records wait

With `waits: true` the menu says how many records the lens has, such as "Late invoices 3". A resource says it with [`waits`](resources.md#how-many-records-wait) and a filter. The page asks every 30 seconds, when a person opens a record, and a second after a save of its own. When the server needs longer than that second to write the change into the list, the menu shows the new number up to 30 seconds later. A tab in the background asks for no number, and asks once when the person comes back.

- From 1,000 records on the menu says "999+". The list itself has the whole number.
- A lens without a waiting record has no number.
- The number counts the records that this person sees in the lens. A lens that is [absent for a person](#who-sees-a-lens) is absent from the answer of the server, with its name and its number.
- Someone without a number at a lens can still open it. When the server counts for longer than 2 seconds, the answer comes without the numbers. A lens whose `where` fails for a person, or whose table the database refuses, has no number, and the others keep theirs.

The number stands here:

| Place                                                                                  | What it counts                                                               |
| -------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| an entry of the menu                                                                   | its own number, or the sum of the lenses it hides                            |
| the menu as narrow icons                                                               | the same, at the corner of the icon                                          |
| a folded group                                                                         | the sum of the entries it hides                                              |
| the panel "All resources"                                                              | the number of each entry, and none in search results                         |
| the button "Lenses" of a list [outside the menu](pages.md#keep-a-list-out-of-the-menu) | the sum of its lenses, such as "3 waiting", and each number in the open list |

A record in two lenses counts in both, so a sum can be higher than the number of records.

## A lens stays fresh

An open lens asks for its rows and its number every 15 seconds. A record that somebody else finished leaves the list, and a new one appears. The number in the menu follows a second later. A tab in the background asks for nothing, and asks once when the person comes back.

The rows and their number stand still while a person works: while a row is ticked, while they type in the search or in a cell, and while a dialog or a menu is open. The number in the menu goes on. The next round after that brings the new rows. What the person saves themselves shows at once.

An action from the menu of a row runs on the record that the person reads there, also when somebody else gave the row another one meanwhile. A change of their own can bring such a row under an open menu. The menu closes then, and nothing runs.

A lens of several pages asks for the page before and the page after too, so that the next page opens at once.

## The address

The lens `Late` has the address `/late`. Its filters, its order and its page stand there, as they do for a [list](resources.md#filter-a-list). A lens and a resource with the same address stop the start.

A list with [`inMenu: false`](pages.md#keep-a-list-out-of-the-menu) has a button "Lenses" beside its title.

## Who sees a lens

A person sees the records of a lens that they also see in the list. `sees` and `access` of the [aggregate](rights.md#which-records-a-person-sees) hold in both.

A lens is absent for a person in these cases, and its address says that the page does not exist:

- The person lacks the `right` of the lens or one of the rights of the resource.
- `where`, `sort`, `filters` or a condition of one of its filters name a field that `access` may hide from this person. The rows would tell its value.
- `has` asks [other records](resources.md#ask-the-records-that-name-this-one) that this person may not both list and open, or a field of them that `access` may hide.

The server refuses a query for such a lens with `LensMissing`, the same answer as for a name that nobody declared.

`where` takes every field but a list of relations. The records that such a list names have rights of their own, and the rows of the lens would tell about them.

## A run on a lens

A run on everything reads the records of the lens once, before it changes the first one. It then goes on with these records, also when one of them leaves the lens or the person loses the right of the lens. The [rights of a run](rights.md#who-a-run-works-for) are asked until its end.

A run stops before its first record when the lens is gone by then, such as after a release that renamed it. The person reads that its list is no longer there for them.

A run on a lens with [rows of its own](#rows-of-your-own-queries) asks your query for the page, as the person who started it. It reads every page with the search and the filters of the list, in the order of `sort`, before it changes the first record. Two rows of one record count once, and a row whose `by` is `null` is left out.

- The right of the lens and the rights of its three queries hold until the end of the run. When the person loses one, the run stops, and the person reads that its list is no longer there for them.
- A query that refuses ends the run, and the person reads that its list did not answer. A run whose reading breaks or takes more than a minute for all pages starts to read again, four times in all, and then ends as failed. No record has changed by then.
- A row that moves to a page that the run has read already is missing in the run. Sort by a field that keeps its value, such as the day of a request.

## Rows of your own queries

`Admin.Lens` declares a list whose rows come from three queries of yours. Each row names a record of the resource. This list has one row for each request, and each request names a room. This is `rooms.ts`:

```ts rooms.ts
import * as Domain from '@alchemy.run/domain';
import * as Schema from 'effect/Schema';
import * as Admin from 'pilaster';
import { CursorRefused } from 'pilaster/domain';
import { Records } from './records.ts';
import { SignedIn } from './session.ts';

const Room = Schema.Struct({ id: Schema.String, name: Schema.String.check(Schema.isNonEmpty()) });

export class RoomRecord extends Records.Aggregate('Room', {
	schema: Room,
	right: SignedIn
}) {}

export const Request = Schema.Struct({
	id: Schema.String,
	roomId: Schema.String.pipe(Admin.refersTo(() => RoomRecord.schema)),
	day: Schema.String.annotate({ admin: { kind: 'date' } }),
	personId: Schema.String,
	note: Schema.String
});

const middleware = [SignedIn] as const;
const filters = Schema.Struct({ day: Admin.filterOf(Request.fields.day) });
const listing = {
	filters,
	sort: Schema.Struct({ by: Schema.Literal('day'), descending: Schema.Boolean }),
	take: Admin.PageSize
};
const Cursor = Schema.NullOr(Schema.String);

export class RequestPage extends Domain.Query('RequestPage', {
	middleware,
	input: { ...listing, after: Admin.After },
	success: Admin.LensPage(Request),
	rejects: [CursorRefused]
}) {}
export class RequestCount extends Domain.Query('RequestCount', {
	middleware,
	input: { filters },
	success: Schema.Int
}) {}
export class RequestLastPage extends Domain.Query('RequestLastPage', {
	middleware,
	input: listing,
	success: Cursor
}) {}

class Requests extends Admin.Lens('Requests', {
	schema: Request,
	reads: { list: RequestPage, total: RequestCount, lastPage: RequestLastPage },
	record: { of: RoomRecord.schema, by: 'roomId' },
	list: ['day', 'note'],
	sort: { by: 'day' },
	filters: ['day']
}) {}

export class Rooms extends Records.Resource('Rooms', {
	from: RoomRecord,
	right: SignedIn,
	title: 'name',
	lenses: [Requests]
}) {}
```

When the resource has an action with `many: true` or an `onMany`, a run asks the query for the page too. Give the layer of `Records.all` the layer of this query, such as `resources.layer.pipe(Layer.provide(RequestsLive))`. The types ask for it, and the start stops without it. The middleware of the query then provides the person alone, because a run knows nothing else of a call.

Put the three queries into the model beside those of `Records.all`. `connect(api).sources(Rooms)` asks them. For an `Admin.Resource` with sources by hand, add the layer `connect(api).lenses(Rooms)`.

The queries take the words `search`, `filters`, `sort`, `take` and `after`, and each query gets the words that its `input` names. The types refuse a lens that offers a search, a filter or a sort that its queries do not take. With `Admin.After` for `after`, the list can show [all rows on one page](resources.md#all-rows-on-one-page).

| Option         | What it sets                                                           | Without it                     |
| -------------- | ---------------------------------------------------------------------- | ------------------------------ |
| `schema`       | the fields of a row                                                    |                                |
| `reads`        | the queries for a page, the count and the last page                    |                                |
| `record`       | `of`, the schema of the resource, and `by`, the relation to its record |                                |
| `list`         | the columns after the one of `by`                                      |                                |
| `sort`         | the order at the start                                                 |                                |
| `sorts`        | more fields with a sort                                                | the field of `sort` alone      |
| `search`       | `true` shows the search                                                | no search                      |
| `filters`      | the fields with a filter                                               | no filter                      |
| `filterGroups` | filters by yes or no that [stand together](resources.md#filter-a-list) | each filter stands alone       |
| `noun`         | the words for one row and for several                                  | made from the name of the lens |

`title`, `help`, `right`, `actions` and `waits` work as in the other lenses. The number is the answer of your query `total`, and the page asks it every 30 seconds.

The filters stand above the list as in [a list of records](resources.md#filter-a-list). A filter by a relation stands in the menu of a row, such as "Only Ada", and limits the list to the rows with this record.

### What your query answers

Nobody but your query decides which rows a person gets and what stands in them. `sees` and `access` of the aggregate hold for the page of the record and for the menu of a row, and your rows pass them by. Leave a row out that the person may not see, and leave out a field that they may not see. The count and the last page need the same limit as the rows.

Apply each filter in all three queries, also when you leave its field out of the row. The panel shows the filter as set and cannot tell that a query ignores it.

`Admin.LensPage` needs the `id` of a row and takes each other field as optional. The `id` of each row is unique in the list. A field that is left out is an empty cell.

This query gives the note of a request to the person who wrote it, and to nobody else. This is `requests.ts`:

```ts requests.ts
import * as Effect from 'effect/Effect';
import { oneOf, type Table } from 'pilaster/domain';
import type { Request, RequestPage } from './rooms.ts';
import { CurrentPerson } from './session.ts';

export const pageOf = Effect.fn(function* (
	requests: Table<typeof Request.Type>,
	nameOf: (roomId: string) => string,
	{ filters, sort, take, after }: (typeof RequestPage)['~input']
) {
	const { id } = yield* CurrentPerson;
	const page = yield* requests.page(oneOf(filters), sort, after, take);
	return {
		...page,
		entries: page.entries.map(({ note, ...request }) => ({
			record: request.personId === id ? { ...request, note } : request,
			labels: { roomId: nameOf(request.roomId) }
		}))
	};
});
```

A search, a filter or a sort by a field tells about its value too. Offer them for fields that everybody with the rights of the lens may see.

`labels` has the name of each record that the row refers to. Leave out the label of a record that the person may not see, or whose title is hidden from them. The row then shows the `id` of the record.

### The rights of the queries

Each of the three queries carries both rights of the resource and the `right` of the lens in its `middleware`. The types refuse a query without the `right` of the lens. The start refuses a query without any of the three, and names the query and the right.

### What a person does with a row

- The first column names the record and opens it. A row whose `by` is `null` has no link, no box and no menu.
- The menu of a row reads the record when it opens, and then offers the actions that fit it.
- An action on ticked rows runs on their records. Two rows of one record are ticked together, and the action takes this record once.
- The box in the head takes the rows of all pages, as in [every list](actions.md#run-it-on-many-records). The foot of the list counts rows. The question before the action names the rows, because the number of their records is known once the run has read them. Once a person leaves a record out, the foot and the question say so in place of a number, such as "All requests but those of 1 room".
