# Rights

A right is a middleware of `effect/rpc`. The server runs it before a command or a query, and the browser asks `holds` for the same right to know what to show.

A person without the right does not see the resource in the menu, the button or the action. A request that they write by hand is refused by the middleware.

## Rights by role

This shop has two roles. A clerk reads the vouchers and never sees the note. The office changes the vouchers. The roles and the rights are in `rights.ts`:

```ts rights.ts
import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as RpcMiddleware from 'effect/rpc/RpcMiddleware';
import * as Schema from 'effect/Schema';
import type { Right } from 'pilaster';
import { recordsOf } from 'pilaster/domain';

const Employee = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	role: Schema.Literals(['clerk', 'office']),
	shopId: Schema.String
});
type Employee = typeof Employee.Type;

export class CurrentEmployee extends Domain.RequestContext<CurrentEmployee>()(
	'CurrentEmployee',
	Employee
) {}
export class SessionEnded extends Schema.TaggedError<SessionEnded>()('SessionEnded', {}) {}
export class NotAllowed extends Schema.TaggedError<NotAllowed>()('NotAllowed', {}) {}

export class SignedIn extends RpcMiddleware.Service<SignedIn, { provides: CurrentEmployee }>()(
	'SignedIn',
	{ error: SessionEnded, requiredForClient: true }
) {}
export class MayChange extends RpcMiddleware.Service<MayChange, { requires: CurrentEmployee }>()(
	'MayChange',
	{ error: NotAllowed }
) {}

export const holds =
	({ role }: Employee) =>
	(right: Right) =>
		right === MayChange ? role === 'office' : true;

export const Records = recordsOf({ session: SignedIn, person: CurrentEmployee, holds });

export const MayChangeLive = Layer.succeed(MayChange, (effect) =>
	Effect.gen(function* () {
		const employee = yield* CurrentEmployee;
		return yield* holds(employee)(MayChange) ? effect : new NotAllowed();
	})
);
```

The server needs `MayChangeLive` beside the layer of `SignedIn`. Here `SignedInLive` finds a `CurrentEmployee`, `admin.ts` has the [resources of this shop](#who-edits-a-record), and `PeopleLive` is for [actions that go on without their caller](#who-a-run-works-for):

```ts server-layers.ts
import * as Domain from '@alchemy.run/domain';
import * as Layer from 'effect/Layer';
import { RecordStore } from 'pilaster/domain';
import { resources, Shop } from './admin.ts';
import { PeopleLive } from './people.ts';
import { MayChangeLive } from './rights.ts';
import { SignedInLive } from './sign-in.ts';

export const ShopLive = resources.guards.pipe(
	Layer.provideMerge(Shop.layer(resources.layer)),
	Layer.provide([Domain.InMemory, RecordStore.layerMemory, PeopleLive]),
	Layer.provideMerge([SignedInLive, MayChangeLive])
);
```

In the browser, `person` of [`main.ts`](getting-started.md#open-it-in-the-browser) is `CurrentEmployee`, and `holds` gets the employee as the server knows them.

`Records.Aggregate` takes the right to change a record. `Records.Resource` takes the right to read it.

```ts vouchers.ts
import * as Schema from 'effect/Schema';
import { MayChange, Records, SignedIn } from './rights.ts';

const Voucher = Schema.Struct({
	id: Schema.String,
	code: Schema.String.check(Schema.isNonEmpty()),
	value: Schema.Int,
	shopId: Schema.String,
	note: Schema.String
});

export class VoucherRecord extends Records.Aggregate('Voucher', {
	schema: Voucher,
	right: MayChange,
	sees: ({ role, shopId }) => (role === 'office' ? {} : { shopId }),
	access: {
		note: { hidden: ({ person }) => person.role !== 'office' },
		value: { readOnly: ({ values }) => (values.value ?? 0) > 100 }
	}
}) {}

export class Vouchers extends Records.Resource('Vouchers', {
	from: VoucherRecord,
	right: SignedIn,
	title: 'code',
	search: ['code'],
	sorts: ['code']
}) {}
```

`right` of a resource also takes two rights, `{ list, record }`. The first opens the list, and the second the page of a record. A person who holds only the second opens a record by its address, such as a room by the link on their booking. A person who holds only the first gets one number: how many records the list has.

A relation offers its records to a person who may list them, and to everybody who may send the form with this field. In a filter, it offers them to everybody who may open the list or the [lens](lenses.md) with this filter.

A command of your own names its right after the session: `middleware: [SignedIn, MayChange]`.

## When a role changes

The admin asks the server who the person is: on each load, every 30 seconds in a visible tab, on the return to the tab, and at once after the server refused a command for a right. The open page follows a new role without a new sign-in.

| What is open when the right goes            | What the person sees                                                                |
| ------------------------------------------- | ----------------------------------------------------------------------------------- |
| a list or the page of a record              | "You do not have the right to see vouchers."                                        |
| a calendar, an import or a page of your own | "This page does not exist."                                                         |
| a form                                      | everything they typed, with a sentence at each field that they may no longer change |
| a button, an action or an entry of the menu | it is gone                                                                          |

With the right, all of it comes back, and the form saves what they typed, also when the server refused it in the meantime. An import starts again with the choice of its file. Pins, saved views and columns stay, because they belong to the `id` of the person.

The role in the browser decides only what the admin shows. The server checks the right on each request, so a person who writes another role into their browser reads and changes nothing more.

While the row of a person does not fit the class, the page keeps their last role, and the log names their `id` and the field.

## Which records a person sees

`sees` answers with a filter. A clerk sees the vouchers of their own shop. The server applies it to the list, the search, the counts, the page, the history and the choices of a relation. A record outside of it answers like a record that does not exist, with two exceptions:

- A create with the `id` of such a record is refused, because two records cannot have one `id`.
- A record that refers to it shows its `id`, and no name.

Use generated ids where an `id` like `royal-palace` says too much.

A list of relations counts the records that the person sees. When all of its tags are hidden from a person, the record stands for them under "No tags", and "Has a value" leaves it out.

A [filter over other records](resources.md#ask-the-records-that-name-this-one) counts those that the person sees. A room whose only repair is hidden from them stands under "None".

An empty filter lets a person see every record.

## Which links a person sees

A [link](resources.md#link-two-records) has a right of its own. A person with it links two records that they see, also without the right to change either of them.

A person sees a link when they see both of its records and pass its own `sees`. For everybody else it is absent from the lists, the counts, the search, the export and its address. The choice of records shows a linked record with a mark. A record whose link is hidden from the person stands there without one.

| They try                                      | The answer                                                      |
| --------------------------------------------- | --------------------------------------------------------------- |
| to link a pair that has a link they see       | `LinkExists`, with the name of the record                       |
| to link a pair whose link is hidden from them | `ReferenceRefused`, as for a record that is archived or missing |
| to change or remove a hidden link by its ID   | `RecordMissing`, as for a link that never was                   |

The second answer still tells something. The person chose a record that the choice offers, and it is refused, so they can conclude that a hidden link stands between the two. For an agreement that nobody may guess, hide the record itself with a `sees` rule on the supplier. The supplier is then absent from the choice, and its links with it.

The `revision` of a link counts its whole past. A link that a person makes anew after a hidden one was removed starts above 1, so they can conclude that the pair was linked before. The history leaves out who linked it then, and when: an entry from before the last "Added" stands there only for a person who may see that state of the link.

The [histories of both records](resources.md#links-in-the-history) name a link only to a person who may see it with its values of today, or with its last ones once it was removed. Each entry also has to pass `sees` with the values of its own time. Take a person who sees costs below 100 €:

| The link                         | The histories of the product and the supplier  |
| -------------------------------- | ---------------------------------------------- |
| cost 50 €, and costs 500 € today | have no entry about it                         |
| cost 500 €, and costs 60 € today | have the change with 60 €, and leave 500 € out |

This person can conclude from the second one that the link was hidden from them before.

After one of the two records was deleted for good, its values are gone, and the server can no longer ask `sees` about them. "A link to a deleted supplier ended" goes to a person who may read both resources and the links, and for whom `sees` of the supplier and of the link is missing or answers with an empty filter. The person who deleted the supplier reads it as well, as long as they may read all three. A link that was removed before the deletion has no such entry.

`access` of a link takes its own fields, such as `cost`. The ID of a link names both records, so a rule on a field of `between` would hide nothing, and the declaration refuses it. Hide the whole link with `sees`.

## What the times of a record tell

`createdAt`, `changedAt` and `revision` belong to the whole record. A person who may see the record reads them, also when `access` hides a field from them. When somebody else changes the hidden field, this person reads that the record changed, and when. The value stays on the server. For a change that nobody may notice, keep the field in a record of its own with its own right.

`sees` hides the times with the record. A record that a person sees since today shows the day it was created, also when it was hidden from them on that day. A link shows the day of its last "Added".

## What an order tells

The right to change a record is also the right to move it in an [order](resources.md#an-order-that-people-make). A person without it sees the order and has no handle. `sees` holds for the moved record and for both neighbours. A person for whom `access` hides the field of `within` moves nothing and gets no list in this order, because a change of the parent would show there.

The place of a record stays on the server. A person who moves a record between two rows does not learn whether hidden records stand there too. Its history says "Moved" after each move, also after one to the place where it stood. An export has the order and tells no place.

## Who sees that a record was deleted

`deletes` on an aggregate takes the right to [delete a record for good](storage.md#delete-a-record-for-good). It is a right of its own: a person who may change a record archives and restores it, and needs this one to delete it. The values are gone after that, so the server can no longer ask `sees` about them. It goes by the person:

| Person                                                                       | At the address of the record       | In a field that points at it |
| ---------------------------------------------------------------------------- | ---------------------------------- | ---------------------------- |
| may read the resource, and `sees` is missing or answers with an empty filter | "Deleted", with the person and day | "Deleted", as text           |
| deleted the record, and may read the resource                                | the same                           | the same                     |
| may read the resource, and `sees` answers with a filter                      | the answer for no record           | nothing, as for a hidden one |
| may not read the resource                                                    | refused, as before                 | nothing                      |

A person with a filter gets no record, also when they saw it before. A person with the right to delete who reads "Deleted" also learns whether the values are still being removed, or since when they are gone.

## What the question before an archive says

A person who archives or deletes a record reads [what still names it](actions.md#what-still-names-a-record). The numbers count the records that this person sees in the list. The sentence "Records that you cannot see may name this voucher too." stands there when one of these holds for a resource that can name the record:

- The person may not list the resource.
- `sees` answers this person with a filter.
- A rule for `hidden` can close the field that names the record. The admin then asks no number for this field.
- The resource holds [links](#which-links-a-person-sees), and the person may not open the records on the other side, or their `sees` answers this person with a filter.

The declaration alone decides, and the question reads the same whether such a record exists or not. So the sentence tells nothing about the hidden ones.

The admin cannot read which rows your own queries leave out. An `Admin.Resource` therefore counts as narrowed for everybody, and an archive of a record that it can name asks each time. When some people get every row, say so with `narrows`:

```ts pickups.ts
import * as Domain from '@alchemy.run/domain';
import * as Schema from 'effect/Schema';
import * as Admin from 'pilaster';
import { CurrentEmployee, SignedIn } from './rights.ts';
import { VoucherRecord } from './vouchers.ts';

const Pickup = Schema.Struct({
	id: Schema.String,
	at: Schema.Int.annotate({ admin: { kind: 'dateTime' } }),
	voucherId: Schema.String.pipe(Admin.refersTo(() => VoucherRecord.schema))
});

const middleware = [SignedIn] as const;
const filters = Schema.Struct({ voucherId: Admin.filterOf(Pickup.fields.voucherId) });

class PickupPage extends Domain.Query('PickupPage', {
	middleware,
	input: { filters, take: Admin.PageSize, after: Admin.After },
	success: Admin.LensPage(Pickup)
}) {}
class PickupCount extends Domain.Query('PickupCount', {
	middleware,
	input: { filters },
	success: Schema.Int
}) {}
class PickupLastPage extends Domain.Query('PickupLastPage', {
	middleware,
	input: { filters, take: Admin.PageSize },
	success: Schema.NullOr(Schema.String)
}) {}
class PickupDetails extends Domain.Query('PickupDetails', {
	middleware,
	input: { id: Schema.String },
	success: Schema.NullOr(Pickup)
}) {}

export class Pickups extends Admin.Resource('Pickups', {
	schema: Pickup,
	right: SignedIn,
	reads: {
		list: PickupPage,
		total: PickupCount,
		lastPage: PickupLastPage,
		record: PickupDetails
	},
	title: 'id',
	person: CurrentEmployee,
	narrows: ({ role }) => role !== 'office'
}) {}
```

`PickupCount` takes a filter by `voucherId`, so the question has the number of pickups. The office reads it without the sentence.

`Records.Resource` takes the answer from `sees`, so it needs no `narrows`.

## Which fields a person sees

`access` has a rule for a field, asked with the person and the values of the record.

- `hidden` keeps the value on the server. The browser gets the name of the field and no value. The list has no filter, search or sort by a field that is hidden from this person, and no [filter with a condition](resources.md#a-filter-with-a-condition-of-your-own) that names it. An action whose `when`, `during` or `blockedBy` reads such a field is not offered to them.
- `readOnly` shows the value without an input. A command that changes it anyway is refused with `FieldClosed`.
- A new record needs its required fields. A person who may never fill in one of them finds no "New voucher" and no "Duplicate": in the list, the calendar, the search and beside a choice. When another input of the form can open the field, they find both. A rule that closes a field only once it has a value leaves it open in the form of a new record.

A command of your own that takes such a field needs `FieldClosed` in its `rejects`. The definition says so at the start of the server.

A field that is [in use only for some values](resources.md#fill-in-a-field-only-while-it-is-in-use) of another field is hidden wherever the other one is hidden, and the start asks for the rule `hidden` on both. A person who may not change the price cannot empty it through the tickets either: the form is refused with "This would empty Price, and you may not change it.", or with "This would set Place to In the house, and you may not change it." for a fixed value. A command of your own may empty it, as it may write any closed field. This also happens when `decide` names only the tickets. Take a right for the command that covers the price.

A field that is [copied from another record](fields.md#copy-a-field-of-a-chosen-record) is hidden wherever its reference is hidden. The start asks for the rule `hidden` on both, and it refuses a copy of a field that has this rule in the other record. A machine that `sees` hides from the person is refused like one that does not exist, and no answer tells its drive.

## Who reads a secret

A [secret](fields.md#a-secret) reaches nobody with a page, a list or a file. `reveals` of the aggregate names the right to read one, beside the rights of the session and of the record. A field with a rule `hidden` and a record outside `sees` stay closed to a person with this right too.

- Each reading leaves an entry with the name of the person and the time. The history shows it to everybody who reads the record. A person from whom the field is hidden reads "Opened a field that you cannot see".
- The answer waits for the entry. When the entry cannot be saved, the person gets no value.
- A person who may change the field and lacks `reveals` can replace a password that they cannot read.

## What an earlier state tells

Each entry in the history of a `Records.Aggregate` has its `revision`, and `opens` says whether the person can go back to that state. The query of the page answers its values, such as `VoucherDetails({ id, past: 4 })`. A state opens for a person who may change the record now, while the record is active. The rules of today decide over the old values too:

- `values` has the fields that the person may see in both states and may change now.
- `stays` names each field whose value of then does not come back, with the reason:

| `why`    | The field                                                                                                                                                      |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `closed` | is hidden from the person in one of the two states, named whether its value differs or not. Or it is read-only now, and its value differs                      |
| `gone`   | held a record that the person can no longer choose, or a file that the server has deleted. `name` and `now` say which one and why, when the person may know it |
| `action` | is missing in the update command of the project, and its value differs                                                                                         |
| `copied` | is copied from a record that comes back, and gets the value that this record has today                                                                         |

`past` is `null` for a state that `sees` hides from the person, for a revision that nobody has, for the state of today, for an archived record, for a state in which it was archived and for each [link](#which-links-a-person-sees). A record outside of `sees` is `null` as a whole. A list of references leaves out the records that are hidden from the person, as the page does.

[Going back](resources.md#go-back-to-an-earlier-state) is a change like each other one. The update command asks its own right and its checks, and writes one entry.

## Who may export

A person who [saves a list as a file](resources.md#export-a-list) needs four rights together: the right of the session, both rights of the resource and the right of `exports`. The server asks for them at each 1,000 rows. Once one of them is gone, the export ends, and the person gets no file.

- A record outside of `sees` is not in the file.
- A column that is hidden from the person is not in the file. A field that is hidden on one record is an empty cell there.
- An export by a hidden field, as a filter, a search or a sort, is refused like the list.

The file stays with the person after they lose the right.

## What a search tells

The [search over all resources](resources.md#search-over-all-resources) follows the rules of each list. A person gets the same empty answer for a record that does not exist and for one that they may not see.

- A resource is searched when the person has both of its rights. The answer has no name of any other, also when that one is slow or fails.
- A record outside of `sees` is in no hit and in no number.
- A field with a rule `hidden` that can apply to this person is not searched. A title with such a rule sorts nothing. A hit whose title is hidden has `null` in its place.

## What the offers of a field tell

A field with [`offersUsed`](fields.md#offer-the-texts-in-use) offers the texts of other records. A person gets the same empty answer for a text that nobody has and for one that only hidden records have.

- The answer has at most eight texts and no number.
- A record outside of `sees` and an archived record count for nothing, also in the order of the offers.
- A person for whom a rule `hidden` may hide the field, in all records or in some, gets no offers. The server refuses each question with `FieldUnseen`, whatever was typed, as it does for tags.

## What a unique value tells

The server refuses a value of a [`unique`](fields.md#one-value-one-record) field that another record has. So a person who may set the field can learn that a value is taken, also by a record that they may not see.

- For a record outside of `sees`, or with the field hidden, the refusal names the field alone. It says "This email is taken.", and the browser gets no ID.
- For a record that the person sees, the refusal has its ID.
- A person who may not set the field reads that it is closed to them, and nothing about the value.
- For [several fields together](fields.md#several-fields-together), a person who may set one of them learns that the record would share all of them with another one. So none of them can be a field that `access` can hide.

## Who a run works for

An [action on many records](actions.md#run-it-on-many-records) goes on after its caller has left. `Records.People` tells the server who this person is now.

```ts people.ts
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import { Records } from './rights.ts';

const employees = [{ id: 'ada', name: 'Ada', role: 'office' as const, shopId: 'lisbon' }];

export const PeopleLive = Layer.succeed(Records.People, {
	now: (id) => Effect.sync(() => employees.find((employee) => employee.id === id))
});
```

The server knows the person by their `id` alone, so an `id` stands for one person over all your directories. When customers and employees come from two of them, put a prefix in front, such as `customer:ada`. Otherwise a run of the one works with the rights of the other, and each of them opens the results of both.

Read the person from the place where you change roles, and answer with `null` or `undefined` for one who left. The server asks at least every second while a run works. It passes the answer to `holds` with the right of the session, both rights of the resource and each right of the command. Once one of them is gone, the run begins no other record. A command that has begun ends, and the rest of the records is left out.

An [import](import.md#who-may-import) works for its person in the same way. It also needs the right of `imports` and each right to create a record, and for a file that may change records each right to change one.

Let `holds` answer `false` for the right of the session when an account is closed. A run has no token that could end.

### What a work reads

A [work](actions.md#work-that-takes-minutes) runs for the person who started it. At least every second the server asks for the right of the session, the right of the work and both rights of each resource that it has read. Once one of them is gone, the work is stopped.

- `run.rows` gives the records that `sees` leaves to this person. A person without a right of the resource gets no row, and the work is stopped.
- A field that is hidden from the person is absent from its row. TypeScript knows each field with a rule `hidden` as optional, so a sum over it asks you what a missing value counts.
- A field with a rule `readOnly` alone is in each row.
- A filter over a field that is hidden from the person ends the work, and its answer names the field.
- `run.rows` is the only part that applies these rules. A table that your function reads by itself gives it everything.

The person who started a work opens its result, and only while they hold the same rights: the one of the session, the one of the work and both of each resource that it has read. Without one of them the panel and `PilasterResult` give no result, and it opens again once the person has the right back within the 7 days. A resource that your model no longer has closes the results that were read from it.

The rights are asked at each opening, and `sees` and hidden fields only when a row is read. So a result holds what this person saw at that time: a record or a field that is hidden from them later stays in it until its 7 days are over. The same holds for the ids in a list of references, which a row has only with the right `record` of the other resource: a report over products still holds the ids of their suppliers after the person lost the right to suppliers. The answer of a step is kept too, so a later attempt writes values into the result that the person saw at the first one. An address of a file that they got before works until it ends.

## Who edits a record

While a person has the form of a record open, the panel tells the others who open this record that person's name. It tells nobody who only reads a record, and the server keeps nothing about them.

The page and the form of a record ask at once and then about every 30 seconds who else edits it. Up to three names stand in one row under the title of the page, and names that do not fit end in an ellipsis. The form shows one name and counts the others. The line blocks nothing, and both people can save.

- A person gets names only for a record that they see, and only with both rights of the resource, `list` and `record`. Any other record answers with no names, like a record that does not exist.
- The server keeps a name only with the right of the `update` command. A person who loses a right goes with their next request.
- The name goes at once when the form or the tab closes, and when the person signs out there. After a crash of the browser it stays for up to 75 seconds. It can also stay that long when a tab closes while one of its requests is on the way.
- A hidden tab stops asking, and its name goes after 75 seconds. With typed input that is not saved, the tab goes on once a minute, and the name stays. After a crash of the browser the name of such a tab stays for up to 150 seconds.
- After a sign-out in another tab the name stays for up to 75 seconds, or for up to 150 when the tab with the form is hidden and has typed input. This holds when [`signOut` ends the session on your server](#how-long-a-session-lasts).
- A tab that gets no answer for 75 seconds names nobody.

The name is the `name` of the person in your session. The resource comes from `Records.Resource`. A record of an `Admin.Resource` with queries of your own has no names, because the server cannot ask who sees it. The pages of a panel with `showsWhoIsHere: false` ask for nobody and have no such line. The server still answers a request that somebody writes by hand.

```ts admin.ts
import * as Domain from '@alchemy.run/domain';
import * as Admin from 'pilaster';
import { Records } from './rights.ts';
import { Vouchers } from './vouchers.ts';

export const resources = Records.all(Vouchers);
export class Shop extends Domain.Model('Shop', resources) {}
export class ShopApi extends Domain.Api('ShopApi', { model: Shop }) {}
export class ShopAdmin extends Admin.Panel('ShopAdmin', {
	serves: ShopApi,
	resources: [Vouchers],
	showsWhoIsHere: false
}) {}
```

## When a person leaves

The server keeps the pins and the saved views of a person. Only this person reads and changes them. The search or the filter of a view can hold a name, so delete them with the account. The browser forgets the views when the person signs out.

```ts leaving.ts
import * as Effect from 'effect/Effect';
import { Records } from './rights.ts';

export const leave = Effect.fn(function* <E, R>(
	id: string,
	closeAccount: Effect.Effect<void, E, R>
) {
	yield* closeAccount;
	yield* Records.Desk.forget(id);
});
```

`forget` also takes the name of the person off the [views that they shared](resources.md#views-that-a-team-shares). The views stay, because the team uses them. A search or a filter of such a view can hold a name, and it stays until somebody removes the view. [`Records.Team.forget`](resources.md#views-that-a-team-shares) removes each view that passes a test of yours, such as one whose search has the name.

`forget` also deletes the [notices](notices.md) to this person, what they read or removed of the others, and which records they edit. It needs the layer of `RecordStore` that your server uses.

Close the account first. A tab that is still signed in can save a view after the deletion.

Send no notice to an `id` after `forget`, and give no `id` a second time. A notice that you send later waits up to 92 days for the next person with this `id`.

A [notice](notices.md) to a right stays for up to 92 days, also when its text names this person. The database keeps the `id` of the person. A run on many records keeps its filter and the name of the person until 7 days after its end. The history of a record keeps the name of each person who changed it.

`Records.Desk.forget` deletes what a person kept for themselves. It changes no record. When a record is about this person, such as a customer, [delete that record](storage.md#delete-a-record-for-good) as well. That takes its history along, and it leaves the pins and views of everybody as they are.

## How long a session lasts

The browser keeps the person and the token of a session in its local storage until the person signs out. A browser that blocks the data of the site forgets both at each reload, and the person signs in again. A script on your page can read both there. Let the server end each session after a time, as [the one in Postgres](storage.md#sessions) does, and answer a request with an old token with the error in `ended` of `mountAdmin`. The person signs in again over the open page.

`signOut` of `mountAdmin` gets the token when a person signs out. End the session on your server there, as in [Getting started](getting-started.md#open-it-in-the-browser). Without it, the server goes on accepting the token, and somebody who copied it stays signed in.

## What to watch

- A [copy](fields.md#copy-a-field-of-a-chosen-record) belongs to the record that took it. Whoever may read a repair reads its drive, also when the machine is hidden from them. Give the drive of the repair the rule `hidden` when this tells too much.
- Write no check that compares a hidden field with one that the person may edit. The refusal tells whether their value is above or below the hidden one, so a few tries find it. The same holds for [`offers`](fields.md#offer-only-the-records-that-fit): a person who may change a booking and not open it finds its building by sending a few rooms.
- A person from whom only the price is hidden learns that it has a value when they set the tickets to "Free", because the server refuses to empty what they cannot see. The refusal names no field and no value.
- A field with the rule `hidden` and an [`else`](resources.md#fill-in-a-field-only-while-it-is-in-use) tells a person who may change the deciding field whether it has the fixed value, because the server accepts the change only then.
- A `readOnly` rule that reads a hidden field tells something about its value, because the page shows the lock.
- A person can send the command of an action that they are not offered, and its refusal tells the reason. Give the command a right that they lack.
- A shared view has the search text that its author typed, and everybody who may open the list reads it. The server removes the filters of hidden fields, and it cannot know that a search text came from a hidden field.
- A shared view that filters by a record keeps the ID of this record. A person who may not see the record reads the ID and gets an empty list.
- The `version` of a shared view counts the changes of all shared views. A person reads from it how many changes came in between, also on lists that are closed to them.
- A check that reads a list of references reads the hidden ones too. Write its text so that it names none of them, and make no check that only a hidden one can fail.
- A command that you write by hand answers with what you put into `reply`. No rule removes hidden fields from it.
- `holds` in the browser decides only what the page shows. The middleware on the server is the protection.
- An open page of a record hears of each change until its connection closes, also after the person lost the right. It gets the number of the change and no value, and the server refuses to read the record again.
- On the server, a list and a record ask `holds` as well. Use `holds` in the middleware, as `MayChangeLive` does, so that both give the same answer. A person who passes the middleware and is refused by `holds` gets an error, and no record.
