# Lenses

A lens is a second list of the same records for one task, such as the orders that are late. It has columns, an order, filters and actions of its own. It stands under its resource in the menu.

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
	filters: ['total']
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

`where` gets the person who asks and the time of the server, in milliseconds. The types check it against the schema. The rows, the count, the numbers and a run on "Select all" use the same `where`.

`archivedBy` holds the name of a person, so two people with one name share the lens `ArchivedByMe`.

A field that holds a day, such as a `dueOn` of `2027-01-05`, needs the day in the zone of your project. The server may run in another one:

```ts day.ts
const format = new Intl.DateTimeFormat('sv', { timeZone: 'Europe/Berlin', dateStyle: 'short' });

export const dayOf = (at: number) => format.format(at);
```

The lens then says `where: ({ now }) => ({ dueOn: { lt: dayOf(now) } })`.

## Options

`from` and `where` are required.

| Option    | What it sets                                           | Without it                     |
| --------- | ------------------------------------------------------ | ------------------------------ |
| `from`    | the aggregate of the resource                          |                                |
| `where`   | the records of the lens                                |                                |
| `title`   | the heading and the entry in the menu                  | made from the name of the lens |
| `help`    | a line under the heading                               | the link to all records alone  |
| `right`   | a [right](rights.md) beside the one of the resource    | the right of the resource      |
| `list`    | the columns                                            | the columns of the resource    |
| `sort`    | the order at the start, and after the third click      | the first of `sorts`           |
| `filters` | the fields with a [filter](resources.md#filter-a-list) | no filter                      |
| `actions` | some of the [actions](actions.md) of the resource      | every action on a record       |

A column with [seven days of a metric](dashboards.md#show-seven-days-in-each-row) stands in the lenses of a resource too. A person hides it in each list with the button "Columns".

The search, the page of a record and its form are those of the resource. A lens has no button for a new record.

Archived records are left out until `where` names `archived`. With `archived` in `filters`, a lens has the links "Active" and "Archived" with their numbers, as a [list](actions.md#restore-an-archived-record) does. `sort` then holds for "Active", and "Archived" starts with the last archived record.

`sort` and `filters` may name a field that the resource has neither in `sorts` nor in `filters`. The table stays as it is, and `version` too. A caller of the Api may then sort the whole list by the field of `sort` as well. This holds for each person who may see the field, also when the lens is absent for them.

A lens without `sort` shows its records in the first order of `sorts` that the person may see. When `access` may hide each of them, the start stops and asks for a sort that everybody may see.

## The address

The lens `Late` has the address `/late`. Its filters, its order and its page stand there, as they do for a [list](resources.md#filter-a-list). A lens and a resource with the same address stop the start.

A list with [`inMenu: false`](pages.md#keep-a-list-out-of-the-menu) has a button "Lenses" beside its title.

## Who sees a lens

A person sees the records of a lens that they also see in the list. `sees` and `access` of the [aggregate](rights.md#which-records-a-person-sees) hold in both.

A lens is absent for a person in these cases, and its address says that the page does not exist:

- The person lacks the `right` of the lens or one of the rights of the resource.
- `where`, `sort` or `filters` name a field that `access` may hide from this person. The rows would tell its value.

The server refuses a query for such a lens with `LensMissing`, the same answer as for a name that nobody declared.

`where` takes every field but a list of relations. The records that such a list names have rights of their own, and the rows of the lens would tell about them.

## A run on a lens

A run on "Select all" reads the records of the lens once, before it changes the first one. It then goes on with these records, also when one of them leaves the lens or the person loses the right of the lens. The [rights of a run](rights.md#who-a-run-works-for) are asked until its end.

A run stops before its first record when the lens is gone by then, such as after a release that renamed it. The person reads that its list is no longer there for them.
