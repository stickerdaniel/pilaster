# Actions

A record of `Records.Aggregate` has actions to create, edit, archive and restore it. An action of your own runs a command, such as stopping a coupon.

## A command of your own

The command takes the `id` of the record and what the person types. Its rule in `decide` answers with the fields that change, or with a rejection.

Here only the command changes `state` and `reason`. Both have a first value, and `access` closes them, so the form for a new coupon does not ask for them. The input of the command has a name of its own, `because`, since a command that takes a closed field is refused.

```ts coupons.ts
import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import * as Admin from 'pilaster';
import { RecordArchived, RecordMissing, snapshotOf } from 'pilaster/domain';
import { Records } from './records.ts';
import { SignedIn } from './session.ts';

const Coupon = Schema.Struct({
	id: Schema.String,
	code: Schema.String.check(Schema.isNonEmpty()),
	uses: Schema.Int,
	state: Schema.Literals(['active', 'stopped']).pipe(
		Schema.withDecodingDefaultKey(Effect.succeed('active' as const))
	),
	reason: Schema.String.pipe(Schema.withDecodingDefaultKey(Effect.succeed('')))
});

class CouponStopped extends Domain.Event('CouponStopped', snapshotOf(Coupon)) {}
class IsStopped extends Domain.Rejection('IsStopped') {}

class StopCoupon extends Domain.Command('StopCoupon', {
	middleware: [SignedIn],
	input: {
		id: Schema.String,
		because: Schema.String.check(Schema.isNonEmpty()).annotate({
			title: 'Reason',
			admin: { kind: 'longText' }
		})
	},
	events: [CouponStopped],
	rejects: [RecordMissing, RecordArchived, IsStopped]
}) {}

export class CouponRecord extends Records.Aggregate('Coupon', {
	schema: Coupon,
	right: SignedIn,
	access: { state: { readOnly: () => true }, reason: { readOnly: () => true } },
	commands: [StopCoupon],
	decide: {
		StopCoupon: ({ state }, { because }) =>
			state === 'stopped' ? new IsStopped() : { state: 'stopped' as const, reason: because }
	}
}) {}
```

`snapshotOf` puts the whole record into the event, so the history of the record shows the change.

The admin answers with `RecordMissing` for a record that the person may not see, and with `RecordArchived` for an archived one. Without `RecordArchived` in `rejects`, the command runs on an archived record too. A schema with a [check over several fields](resources.md#check-several-fields-together) needs `RecordUnfit` from `pilaster/domain` in `rejects` as well. The server names a missing one when it starts.

## Offer it on a record

`Admin.Action` says when a person sees the command and what the dialog asks.

```ts coupons.ts
class Stop extends Admin.Action('Stop', {
	command: StopCoupon,
	right: SignedIn,
	on: CouponRecord.schema,
	title: 'Stop coupon',
	dismiss: 'Keep it active',
	danger: true,
	when: { state: ['active'], archived: [false] },
	given: { id: 'id' },
	sets: { state: 'stopped' },
	text: ({ code }) => `Nobody will be able to use ${code} any more.`,
	refusals: {
		IsStopped: {
			current: () => ({ state: 'stopped' as const }),
			text: () => 'Somebody else stopped it already.'
		}
	}
}) {}

export class Coupons extends Records.Resource('Coupons', {
	from: CouponRecord,
	right: SignedIn,
	title: 'code',
	search: ['code'],
	filters: ['state'],
	actions: [Stop]
}) {}
```

| Option              | What it does                                                                                                          |
| ------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `command`, `right`  | the command that runs, and the right it needs                                                                         |
| `on`                | the schema of the record. Without it, the action stands above the list and belongs to no record                       |
| `when`              | the values of a record that offers the action. Other records do not show it                                           |
| `given`             | the inputs that the record fills, such as its `id`. `Admin.NewId` makes a new one. The form asks for the other inputs |
| `sets`              | the values that the page shows at once, before the server has answered                                                |
| `ask`               | `false` [runs the action on the click](#run-it-on-the-click), without a dialog                                        |
| `text`              | the question in the dialog                                                                                            |
| `done`              | the last word of the success message, such as `stopped` in "T-1 stopped"                                              |
| `tells`             | the second line of that message, a function of the reply                                                              |
| `downloads`         | the file that the browser saves after the command, [made from the reply](#save-a-file-after-the-command)              |
| `opens`             | the page that opens after the command, [named by the reply](#open-a-page-after-the-command)                           |
| `danger`            | the red button                                                                                                        |
| `submit`, `dismiss` | the words on the two buttons, `title` and "Cancel" without them                                                       |
| `refusals`          | a sentence for each rejection. `at` names the input it stands at, and `current` the values that the record has now    |
| `suggests`          | a first value for one input, made from the others                                                                     |
| `shows`             | the fields of the record that stand in the form without an input                                                      |
| `sections`          | the inputs in groups, as in a resource                                                                                |
| `saves`             | the record in the reply, so that the page shows it at once                                                            |
| `many`              | `true` gives the action a second command that [runs it on many records](#run-it-on-many-records)                      |
| `titleOfMany`       | the title for a number of records, a function of the number. Without it, "Stop coupon" becomes "Stop 46 coupons"      |
| `removes`           | `true` when the record is gone after the command                                                                      |
| `archives`          | `true` when the command [archives the record](#archive-with-a-rule-of-your-own)                                       |
| `restores`          | `true` when the command [brings an archived record back](#restore-an-archived-record)                                 |
| `undoneBy`          | the command that [takes this one back](#take-back-a-change)                                                           |
| `shape`             | `dialog`, `panel` or `page`. Without it, the inputs and their sections decide                                         |

TypeScript refuses a name in `given`, `when` or `refusals` that the command or the record does not have.

The page of a record shows your actions in the order of `actions`. On a window under 1100 px, the first two of them are in one row, and the others are in a menu with Edit and Archive. An archived record has Restore as its first action. A line above its fields says who archived it and when.

## Say why an action is not possible

`blockedBy` answers with a rejection of the command. The action stays in the menu with its reason, and nobody can open it.

`during` gives the action a time, as milliseconds in `from` and `until`. The action comes and goes at these times without a reload.

```ts sales.ts
import * as Domain from '@alchemy.run/domain';
import * as Schema from 'effect/Schema';
import * as Admin from 'pilaster';
import { RecordArchived, RecordMissing, snapshotOf } from 'pilaster/domain';
import { Records } from './records.ts';
import { SignedIn } from './session.ts';

const Sale = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	pieces: Schema.Int,
	start: Schema.Int.annotate({ admin: { kind: 'dateTime' } }),
	announced: Schema.Boolean
});

class SaleAnnounced extends Domain.Event('SaleAnnounced', snapshotOf(Sale)) {}
class NothingToSell extends Domain.Rejection('NothingToSell') {}

class AnnounceSale extends Domain.Command('AnnounceSale', {
	middleware: [SignedIn],
	input: { id: Schema.String },
	events: [SaleAnnounced],
	rejects: [RecordMissing, RecordArchived, NothingToSell]
}) {}

const blocksAnnouncing = ({ pieces }: Pick<typeof Sale.Type, 'pieces'>) =>
	pieces === 0 ? new NothingToSell() : undefined;

export class SaleRecord extends Records.Aggregate('Sale', {
	schema: Sale,
	right: SignedIn,
	commands: [AnnounceSale],
	decide: { AnnounceSale: (sale) => blocksAnnouncing(sale) ?? { announced: true } }
}) {}

class Announce extends Admin.Action('Announce', {
	command: AnnounceSale,
	right: SignedIn,
	on: SaleRecord.schema,
	title: 'Announce',
	when: { announced: [false], archived: [false] },
	during: ({ start }) => ({ until: start }),
	blockedBy: blocksAnnouncing,
	given: { id: 'id' },
	sets: { announced: true },
	refusals: { NothingToSell: { text: () => 'The sale has no pieces yet.' } }
}) {}

export class Sales extends Records.Resource('Sales', {
	from: SaleRecord,
	right: SignedIn,
	title: 'name',
	actions: [Announce]
}) {}
```

The rule stands in `decide` too, because the record can change after the menu opened. Here both call `blocksAnnouncing`.

## A rule over other records

A form can [offer the bikes that are free](fields.md#free-between-two-times) on the days of a booking, and the server asks again at each save. Two people who save at the same moment can both get the bike. This section has the way for a rule that also holds then.

The rule in `decide` and the check of a schema read one record. "Nobody else has the bike on these days" compares several bookings, so they stand in one record: the bike has its bookings as [parts](fields.md#parts-of-a-record), and the check of the bike reads them all.

```ts bikes.ts
import * as Schema from 'effect/Schema';
import * as Admin from 'pilaster';
import { Records } from './records.ts';
import { SignedIn } from './session.ts';

const Booking = Schema.Struct({
	id: Schema.String,
	customer: Schema.String.check(Schema.isNonEmpty()),
	from: Schema.String.annotate({ title: 'First day', admin: { kind: 'date' } }),
	until: Schema.String.annotate({ title: 'Last day', admin: { kind: 'date' } })
}).check(
	Schema.makeFilter(({ from, until }) =>
		from <= until ? undefined : { path: ['until'], issue: 'The last day is before the first.' }
	)
);

const Bike = Schema.Struct({
	id: Schema.String,
	name: Schema.String.check(Schema.isNonEmpty()),
	bookings: Admin.Parts(Booking, { title: 'customer', most: 200 })
}).check(
	Schema.makeFilter(({ bookings }) =>
		bookings.flatMap(({ from, until }, at) => {
			const other = bookings
				.slice(0, at)
				.find((earlier) => from <= earlier.until && earlier.from <= until);
			return other
				? [
						{
							path: ['bookings', at, 'from'],
							issue: `${other.customer} has the bike on these days.`
						}
					]
				: [];
		})
	)
);

export class BikeRecord extends Records.Aggregate('Bike', { schema: Bike, right: SignedIn }) {}

export class Bikes extends Records.Resource('Bikes', {
	from: BikeRecord,
	right: SignedIn,
	title: 'name',
	list: ['name', 'bookings']
}) {}
```

- The check holds for a new bike and for each change, in the form and from a script.
- When two people book the same days at the same moment, the server takes the first booking and refuses the second.
- A bike holds at most 200 bookings, so take the old ones out. Nobody can search or filter the bookings of all bikes in one list.

When a booking has to be a [record of its own](resources.md#when-a-part-is-a-record-of-its-own), the generated commands cannot compare it with the others. Write an aggregate by hand that keeps the days of each bike, and a command that writes both:

```ts bike-days.ts
import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import { RecordExists } from 'pilaster/domain';
import { Records } from './records.ts';
import { CurrentPerson, SignedIn } from './session.ts';

const day = { admin: { kind: 'date' } } as const;
const Booking = Schema.Struct({
	id: Schema.String,
	bikeId: Schema.String,
	customer: Schema.String.check(Schema.isNonEmpty()),
	from: Schema.String.annotate(day),
	until: Schema.String.annotate(day)
});
export class BookingRecord extends Records.Aggregate('Booking', {
	schema: Booking,
	right: SignedIn
}) {}

const { from, until } = Booking.fields;
class DaysTaken extends Domain.Event('DaysTaken', { from, until }) {}
class DaysGone extends Domain.Rejection('DaysGone') {}

export class BikeDays extends Domain.Aggregate('BikeDays', {
	id: Schema.String,
	state: Schema.Array(Schema.Struct({ from, until })),
	initial: [],
	events: [DaysTaken],
	evolve: { DaysTaken: (taken, { from, until }) => [...taken, { from, until }] }
}) {}

class BookBike extends Domain.Command('BookBike', {
	middleware: [SignedIn],
	input: Booking.fields,
	events: [BookingRecord.Created, DaysTaken],
	rejects: [DaysGone, RecordExists]
}) {}

export class BikeBooking extends Domain.Decision(BookBike, {
	reads: { booking: BookingRecord, days: BikeDays },
	keyOf: ({ id, bikeId }) => ({ booking: id, days: bikeId }),
	decide: ({ booking, days }, input) =>
		Effect.gen(function* () {
			if (booking.state) return yield* new RecordExists();
			const { from, until } = input;
			if (days.state.some((taken) => taken.from <= until && from <= taken.until))
				return yield* new DaysGone();
			const { id, name } = yield* CurrentPerson;
			const record = { ...input, revision: 1, archived: false };
			return [
				booking.record(new BookingRecord.Created({ record, by: { id, name } })),
				days.record(new DaysTaken({ from, until }))
			];
		})
}) {}
```

The model names the two classes that stand beside the generated ones, with `aggregates: [...resources.aggregates, BikeDays]` and `decisions: [...resources.decisions, BikeBooking]`. `BikeDays` hears only of the days that a command of yours gives it. The generated commands pass it by, so a change in the form of a booking can still take days that are gone. For a value that one record alone may have, such as a name, the aggregate takes [`unique`](fields.md#one-value-one-record).

`BikeBooking` records `BookingRecord.Created` itself, so it passes `unique` of `BookingRecord` by. Let `CreateBooking` or a command in `commands` of the aggregate write a field that is unique.

## Run it on the click

`ask: false` leaves the dialog out. A click runs the action, and a message says "Blue mug is on sale":

```ts mugs.ts
import * as Domain from '@alchemy.run/domain';
import * as Schema from 'effect/Schema';
import * as Admin from 'pilaster';
import { RecordArchived, RecordMissing, snapshotOf } from 'pilaster/domain';
import { Records } from './records.ts';
import { SignedIn } from './session.ts';

const Mug = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	price: Schema.NullOr(Admin.Money('EUR')),
	onSale: Schema.Boolean
});

class MugOnSale extends Domain.Event('MugOnSale', snapshotOf(Mug)) {}
class PriceMissing extends Domain.Rejection('PriceMissing') {}

class SellMug extends Domain.Command('SellMug', {
	middleware: [SignedIn],
	input: { id: Schema.String },
	events: [MugOnSale],
	rejects: [RecordMissing, RecordArchived, PriceMissing]
}) {}

class MugRecord extends Records.Aggregate('Mug', {
	schema: Mug,
	right: SignedIn,
	commands: [SellMug],
	decide: { SellMug: ({ price }) => (price === null ? new PriceMissing() : { onSale: true }) }
}) {}

class Sell extends Admin.Action('Sell', {
	command: SellMug,
	right: SignedIn,
	on: MugRecord.schema,
	many: true,
	ask: false,
	title: 'Put on sale',
	when: { onSale: [false], archived: [false] },
	given: { id: 'id' },
	sets: { onSale: true },
	done: 'on sale',
	refusals: { PriceMissing: { text: () => 'It has no price yet.' } }
}) {}

export class Mugs extends Records.Resource('Mugs', {
	from: MugRecord,
	right: SignedIn,
	title: 'name',
	filters: ['onSale'],
	actions: [Sell]
}) {}
```

`given` fills each input of such an action. TypeScript refuses `ask: false` beside an input that a person types, `danger`, `text` or `answer`, and the start names it in a declaration without types.

| What happens                      | What the person sees                                                                              |
| --------------------------------- | ------------------------------------------------------------------------------------------------- |
| the command is refused            | a dialog with the sentence from `refusals`. The record keeps its value                            |
| no answer comes                   | a message that offers "Try again". It sends the same command again, and the server counts it once |
| a selection has up to 100 records | the run starts on the click                                                                       |
| a selection has more              | a dialog asks once, with the number of records                                                    |

## Take back a change

After a save, a message says "Hinge saved" with the button "Undo". `Ctrl Z` or `Cmd Z` does the same while no form is open, outside a field and in an open cell of the list that the person has not typed in. The message stays for 10 seconds, and longer while it has the pointer or the focus. It stands over a change of page, and the next save takes its place. When it would cover the field with the focus, it moves to the other end of the page. This holds for the form, for a value in the list, for a move in the calendar and for "Go back to this".

Undo runs the update action of the resource with the former values of the fields that this save changed. The rights, the checks and the history are those of the form. The history keeps both entries. All fields of the save go back together, or none does:

| What happened after the save                | What the person reads                                              |
| ------------------------------------------- | ------------------------------------------------------------------ |
| nothing, or a change of other fields        | "Price is 14.00 € again"                                           |
| somebody else changed the same field        | "Price stays 13.00 €. Bo Lind changed it meanwhile."               |
| the record that the field named is archived | "Supplier stays Brio. ACME can no longer be chosen."               |
| a check refuses the former value            | "The change stays", with the text of the check                     |
| the field is closed to the person now       | "The change stays. Price is closed to you now."                    |
| somebody archived the record                | "The change stays. Bo Lind archived it."                           |
| the person may no longer change the record  | "The change stays. You can no longer change this product."         |
| no answer comes                             | a message that offers "Try again". The server counts the undo once |

A message about a refusal stays until the person closes it, and "Open" leads to the record. A part or a file that the save took out comes back at its place, and so does a [link](resources.md#link-two-records) that a person removed, with its own fields. A save has no "Undo" when it creates a record, adds or edits a link, changes a [secret](fields.md#a-secret), or runs an update command of your own. It has none either when somebody else had made a part of the same change to a list before, such as removing one of the two parts that the save took out.

A command of your own has "Undo" when `undoneBy` names the command that takes it back. That one has the `id` of the record as its only input, and an action of the same resource sends it. The start names the action when none does, and when `undoneBy` stands beside `answer` or `removes`, or on an action without `on`. The message has no button either when the server may refuse the second action: for a person without its right, for one with `during` or `blockedBy`, and for one that asks for another state of the record, such as `restores` after an action that archives nothing. On a record with [`when`](resources.md#fill-in-a-field-only-while-it-is-in-use), the button is there while every field of `when` has its value of `else` before the action, or is empty when it has no `else`. It is missing when one of them has another value, because the action may lose it, and always for a person from whom one of them is hidden. "Go back to this" in the history brings such a value back. An action on several records has no "Undo". These two put a lamp on sale and take it off:

```ts lamps.ts
import * as Domain from '@alchemy.run/domain';
import * as Schema from 'effect/Schema';
import * as Admin from 'pilaster';
import { RecordArchived, RecordMissing, RecordUnfit, snapshotOf } from 'pilaster/domain';
import { Records } from './records.ts';
import { SignedIn } from './session.ts';

const Lamp = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	onSale: Schema.Boolean
});

const shared = {
	middleware: [SignedIn],
	input: { id: Schema.String },
	rejects: [RecordMissing, RecordArchived, RecordUnfit]
} as const;

class LampPutOnSale extends Domain.Event('LampPutOnSale', snapshotOf(Lamp)) {}
class LampTakenOffSale extends Domain.Event('LampTakenOffSale', snapshotOf(Lamp)) {}
class PutOnSale extends Domain.Command('PutOnSale', { ...shared, events: [LampPutOnSale] }) {}
class TakeOffSale extends Domain.Command('TakeOffSale', {
	...shared,
	events: [LampTakenOffSale]
}) {}

export class LampRecord extends Records.Aggregate('Lamp', {
	schema: Lamp,
	right: SignedIn,
	commands: [PutOnSale, TakeOffSale],
	decide: { PutOnSale: () => ({ onSale: true }), TakeOffSale: () => ({ onSale: false }) }
}) {}

class PutOn extends Admin.Action('PutOnSale', {
	command: PutOnSale,
	right: SignedIn,
	on: LampRecord.schema,
	title: 'Put on sale',
	when: { onSale: [false] },
	given: { id: 'id' },
	done: 'put on sale',
	undoneBy: TakeOffSale
}) {}

class TakeOff extends Admin.Action('TakeOffSale', {
	command: TakeOffSale,
	right: SignedIn,
	on: LampRecord.schema,
	title: 'Take off sale',
	when: { onSale: [true] },
	given: { id: 'id' },
	done: 'taken off sale'
}) {}

export class Lamps extends Records.Resource('Lamps', {
	from: LampRecord,
	right: SignedIn,
	title: 'name',
	actions: [PutOn, TakeOff]
}) {}
```

A change that already had an effect outside of the panel, such as a mail, takes [`Admin.lasting`](fields.md#from-an-annotation) at its field. The message of that save has your sentence and no button.

## Restore an archived record

Archive takes a record out of the list, and nobody can change it. Above each list stand two links, "Active" and "Archived", each with the number of its records. Both follow the search and the filters. "Archived" shows the last archived record first, with the day and the person. A link has no number for a person whom the server refuses the count.

Archive runs on the click for one record that no other record names, and a message says "Hinge archived" with the button "Undo". `Ctrl Z` or `Cmd Z` outside a field does the same. The message stays for 10 seconds, and longer while it has the pointer or the focus. A record that others name [asks first](#what-still-names-a-record), and so does a selection.

Later, a person with the `right` of the aggregate restores the record on its page, in the menu of its row, or for a selection of archived records. Restore [runs on the click](#run-it-on-the-click). Each value is back, and the history says "Restored" with the name. A record that refers to an archived one shows the mark "Archived" beside its name.

The record comes back with the values that it had, also when a [check has become stricter](storage.md#when-a-check-gets-stricter) since. Two states stop it:

| The record                                | What the person reads                                          |
| ----------------------------------------- | -------------------------------------------------------------- |
| refers to a record that is archived       | "Parts: Hinge is archived. Restore that one first."            |
| is back, because somebody else was faster | "This repair is back already, so there is nothing to restore." |

`resources.guards` in the server reads the records that it refers to. The type of the server names it when it is missing.

A list can show and sort by `archivedAt` and `archivedBy`, the time of the archive and the name of the person. A record in use has neither. Archive and restore also move `changedAt`, the [time of the last change](resources.md#when-a-record-was-created-and-changed).

A rule of your own takes two lines. `restores: false` on the aggregate leaves `RestoreRepair` out of the Api, so nobody can go around your rule. `restores: true` on your action puts it where Restore stands. It is offered on an archived record and on no other. "Undo" runs it too. A person who holds the right to archive and not the right of your action reads a question before the archive. So does everyone when your action has `during` or `blockedBy`. In this shop, a repair of a scrapped machine stays archived:

```ts repairs.ts
import * as Domain from '@alchemy.run/domain';
import * as Schema from 'effect/Schema';
import * as Admin from 'pilaster';
import { RecordMissing, RecordNotArchived, snapshotOf } from 'pilaster/domain';
import { Records } from './records.ts';
import { SignedIn } from './session.ts';

const Repair = Schema.Struct({
	id: Schema.String,
	title: Schema.String,
	scrapped: Schema.Boolean
});

class RepairReopened extends Domain.Event('RepairReopened', snapshotOf(Repair)) {}
class IsScrapped extends Domain.Rejection('IsScrapped') {}

class ReopenRepair extends Domain.Command('ReopenRepair', {
	middleware: [SignedIn],
	input: { id: Schema.String },
	events: [RepairReopened],
	rejects: [RecordMissing, RecordNotArchived, IsScrapped]
}) {}

class RepairRecord extends Records.Aggregate('Repair', {
	schema: Repair,
	right: SignedIn,
	restores: false,
	commands: [ReopenRepair],
	decide: {
		ReopenRepair: ({ scrapped }) => (scrapped ? new IsScrapped() : { archived: false })
	}
}) {}

class Reopen extends Admin.Action('Reopen', {
	command: ReopenRepair,
	right: SignedIn,
	on: RepairRecord.schema,
	title: 'Restore',
	restores: true,
	given: { id: 'id' },
	refusals: {
		IsScrapped: { text: () => 'This machine is scrapped, so its repair stays archived.' }
	}
}) {}

export class Repairs extends Records.Resource('Repairs', {
	from: RepairRecord,
	right: SignedIn,
	title: 'title',
	actions: [Reopen]
}) {}
```

`decide` sees one record. For a rule over several records, see [A rule over other records](#a-rule-over-other-records).

`RecordNotArchived` in `rejects` answers for a record that is back already. Without it, the command runs on an active record too.

## Archive with a rule of your own

`archives: false` on the aggregate leaves `ArchiveLoan` out of the Api and its button out of the admin, for a record that nobody may archive with a plain click. `archives: true` on your action puts it where Archive stands. It is offered on an active record and on no other. In this library, a loan is closed once the book is back:

```ts loans.ts
import * as Domain from '@alchemy.run/domain';
import * as Schema from 'effect/Schema';
import * as Admin from 'pilaster';
import { RecordArchived, RecordMissing, snapshotOf } from 'pilaster/domain';
import { Records } from './records.ts';
import { SignedIn } from './session.ts';

const Loan = Schema.Struct({
	id: Schema.String,
	book: Schema.String,
	returned: Schema.Boolean
});

class LoanClosed extends Domain.Event('LoanClosed', snapshotOf(Loan)) {}
class BookIsOut extends Domain.Rejection('BookIsOut') {}

class CloseLoan extends Domain.Command('CloseLoan', {
	middleware: [SignedIn],
	input: { id: Schema.String },
	events: [LoanClosed],
	rejects: [RecordMissing, RecordArchived, BookIsOut]
}) {}

class LoanRecord extends Records.Aggregate('Loan', {
	schema: Loan,
	right: SignedIn,
	archives: false,
	commands: [CloseLoan],
	decide: {
		CloseLoan: ({ returned }) => (returned ? { archived: true } : new BookIsOut())
	}
}) {}

class Close extends Admin.Action('Close', {
	command: CloseLoan,
	right: SignedIn,
	on: LoanRecord.schema,
	title: 'Close',
	many: true,
	archives: true,
	given: { id: 'id' },
	refusals: { BookIsOut: { text: () => 'The book is still out.' } }
}) {}

export class Loans extends Records.Resource('Loans', {
	from: LoanRecord,
	right: SignedIn,
	title: 'book',
	actions: [Close]
}) {}
```

What the rest of the admin does with such an aggregate:

| Part                                                   | With your action                                                                                     | Without one                                  |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| "Undo" and Restore                                     | bring the record back, as after Archive. "Undo" needs an action without an input                     | Restore brings back what is archived already |
| a [run on many records](#run-it-on-many-records)       | needs `many: true` on your action. A record that your rule refuses is left out with its reason       | has no way to archive                        |
| an [import](import.md)                                 | makes and changes records as before. "Take the import back" runs your action, and needs `many: true` | has no "Take the import back"                |
| [Delete](storage.md#delete-a-record-for-good) for good | is offered on a record that your action archived                                                     | is offered on what is archived already       |

A record that was archived before you set `archives: false` stays in the list "Archived" with its day, its person and its history.

## What still names a record

A person who archives or deletes a record reads first what names it. Each field with `Admin.refersTo` counts by itself, so a new resource is in the question from its first day:

```ts visits.ts
import * as Schema from 'effect/Schema';
import * as Admin from 'pilaster';
import { Records } from './records.ts';
import { SignedIn } from './session.ts';

const Hall = Schema.Struct({ id: Schema.String, name: Schema.String });

class HallRecord extends Records.Aggregate('Hall', {
	schema: Hall,
	right: SignedIn
}) {}

export class Halls extends Records.Resource('Halls', {
	from: HallRecord,
	right: SignedIn,
	title: 'name'
}) {}

const Visit = Schema.Struct({
	id: Schema.String,
	guest: Schema.String,
	hallId: Schema.String.pipe(Admin.refersTo(() => HallRecord.schema)),
	state: Admin.Choice({ requested: 'Requested', confirmed: 'Confirmed', over: 'Over' })
});

class VisitRecord extends Records.Aggregate('Visit', {
	schema: Visit,
	right: SignedIn
}) {}

export class Visits extends Records.Resource('Visits', {
	from: VisitRecord,
	right: SignedIn,
	title: 'guest',
	filters: ['state'],
	open: { state: ['requested', 'confirmed'] }
}) {}
```

The question before a hall is archived says "31 visits name this hall, 14 of them open". The line opens the list of these visits in a new tab. `open` names the values of a filter that count as open, and an archived visit is never open. Without `open`, or when `open` holds the field that names the hall, the line has the first number alone. An `Admin.Resource` has the second number when its query `total` takes these filters too.

| The records that name it                                                                                                             | What the person reads                                                                                                                         |
| ------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- |
| none, and the person sees every resource that could name it                                                                          | nothing before an archive, which runs on the click                                                                                            |
| are active                                                                                                                           | their number, a line for each field                                                                                                           |
| are archived                                                                                                                         | their number before Delete, and nothing before Archive                                                                                        |
| name it in a list of references                                                                                                      | their number. A visit of two selected halls counts once                                                                                       |
| are [links](resources.md#link-two-records) with it                                                                                   | the number of the records on their other side: "5 suppliers are linked with this hall". Before Delete also "These links will be deleted too." |
| name it in a [part](fields.md#parts-of-a-record)                                                                                     | "Visits may name this hall in their stops."                                                                                                   |
| are out of sight for this person, or [could be](rights.md#what-the-question-before-an-archive-says)                                  | "Records that you cannot see may name this hall too."                                                                                         |
| belong to an [`Admin.Resource`](dashboards.md#a-resource-with-queries-of-your-own) whose query `total` takes no filter for the field | "Records that the panel cannot count may name this hall too."                                                                                 |
| have no answer after a second                                                                                                        | "The number of visits is unknown right now." The person can still archive                                                                     |

An action of your own with `removes` has this question too, above its inputs. [`ask: false`](#run-it-on-the-click) leaves it out.

A number that takes longer than 200 ms brings the question, also when it is zero. After a question there is no "Undo".

A selection has one question with the sums, and the sums include ticked records that name each other. A selection of every row has the sentence "Other records may name some of them."

The number forbids nothing. A visit can come in between the question and the click. It keeps the hall, and its page shows the mark "Archived" beside the name.

## Run it on many records

`many: true` gives an action a second command with the ending `OnMany`. A person, a script or an agent starts it once, and the server works through the records by itself. `onMany: ['Archive', 'Restore']` does the same for archiving and restoring, and `'Delete'` for an aggregate with [`deletes`](storage.md#delete-a-record-for-good). Restore and Delete stand there in the list "Archived".

The list then has a box in front of each row and the button "Actions". The box in the head takes everything that the search and the filters show, on all pages, and a second press takes nothing. A person ticks up to 1,000 rows on any pages, or takes everything and then unticks up to 1,000 rows that will stay as they are. Shift and a press on another box take the rows between as far as they are loaded. When the first row is no longer loaded, such as on the next page or after a long way in "All", the press takes its own row alone, and the list says that Shift starts there. The boxes stand there for a person who has the right of one such action. A record that did not take part stays selected, so the person can start again with these alone.

A button in the header shows how far the run is, on every page, after a reload and on another device. It opens "Your actions" with the runs of this person from the last 7 days. The person stops a run there, reads why a record was left out, tries these again or shows them in the list. A run of more than 40 records opens "Your actions" by itself, and so does a run that left records out while the person is still on its page. A person without a run has no button.

A person reads why a record was left out only with the [rights that the run needs](rights.md#who-a-run-works-for), and on a lens with rows of its own with the rights of this lens too. Without one of them, or when a new version no longer has the action, they read how the run stands and its numbers, without the reasons, the records and what they typed.

```ts parcels.ts
import * as Domain from '@alchemy.run/domain';
import * as Schema from 'effect/Schema';
import * as Admin from 'pilaster';
import { RecordArchived, RecordMissing, snapshotOf } from 'pilaster/domain';
import { Records } from './records.ts';
import { SignedIn } from './session.ts';

const Parcel = Schema.Struct({
	id: Schema.String,
	address: Schema.String,
	state: Admin.Choice({ packed: 'Packed', sent: 'Sent' }),
	carrier: Schema.String
});

class ParcelSent extends Domain.Event('ParcelSent', snapshotOf(Parcel)) {}
class AddressMissing extends Domain.Rejection('AddressMissing') {}

class SendParcel extends Domain.Command('SendParcel', {
	middleware: [SignedIn],
	input: { id: Schema.String, by: Schema.String },
	events: [ParcelSent],
	rejects: [RecordMissing, RecordArchived, AddressMissing]
}) {}

class ParcelRecord extends Records.Aggregate('Parcel', {
	schema: Parcel,
	right: SignedIn,
	commands: [SendParcel],
	decide: {
		SendParcel: ({ address }, { by }) =>
			address === '' ? new AddressMissing() : { state: 'sent' as const, carrier: by }
	}
}) {}

class Send extends Admin.Action('Send', {
	command: SendParcel,
	right: SignedIn,
	on: ParcelRecord.schema,
	many: true,
	title: 'Send parcel',
	when: { state: ['packed'], archived: [false] },
	given: { id: 'id' },
	refusals: { AddressMissing: { text: () => 'It has no address.' } }
}) {}

export class Parcels extends Records.Resource('Parcels', {
	from: ParcelRecord,
	right: SignedIn,
	title: 'address',
	filters: ['state'],
	actions: [Send],
	onMany: ['Archive', 'Restore']
}) {}

export const resources = Records.all(Parcels);

export class Depot extends Domain.Model('Depot', resources) {}
export class DepotApi extends Domain.Api('DepotApi', { model: Depot }) {}
```

The model needs everything that `Records.all` returned, `policies`, `sagas`, `rewrites` and `compactions` included. The server also needs [`Records.People`](rights.md#who-a-run-works-for), which says who a person is now. A run knows this person and nothing else of a request, so a command whose middleware also provides something else is a type error with `many: true`.

```ts weekly.ts
import * as Effect from 'effect/Effect';
import { DepotApi } from './parcels.ts';

export const sendAllPacked = Effect.gen(function* () {
	const depot = yield* DepotApi.Client;
	const id = 'weekly-2027-01-04';
	yield* depot.SendParcelOnMany({
		id,
		chosen: { search: '', filters: { state: ['packed'] } },
		by: 'Bike'
	});
	const answer = yield* depot
		.PilasterRunAnswer({ id })
		.pipe(
			Effect.delay('2 seconds'),
			Effect.repeat({ until: ({ stands }) => stands._tag === 'Ended' })
		);
	return answer;
});
```

- [Run a script](import.md#run-a-script) shows how `sendAllPacked` connects and signs in.
- `chosen` takes `{ search, filters }` for everything that matches when the run begins, or `{ ids }` for at most 1,000 records. `except` beside `search` and `filters` takes the ids of up to 1,000 records that will stay as they are, and the query for the number of records, such as `PartCount`, takes it too. `lens` takes the name of a [lens](lenses.md#a-run-on-a-lens) and limits the run to its records.
- `id` is the name of the run, and each is good for one run. A script that runs each week puts the week into it, such as `weekly-2027-01-04`. A second start with the same `id` answers `PilasterRunIdTaken`, so a script that starts twice sends nothing twice. `PilasterRunNotYours` says that somebody else took the `id`, or that nobody knows after 7 days whose run it was. Nothing was sent then. Look at the records before you take another `id`: when the first run was yours, a second one does its work twice.
- The other inputs are those that the action asks a person for. `given` fills the rest from each record.

`PilasterRunAnswer` says how the run stands. An agent gets the same command and the same query as tools.

| `stands`  | What it means                                                                                                  |
| --------- | -------------------------------------------------------------------------------------------------------------- |
| `Waiting` | the run has not read its records. `before` counts the runs that work first                                     |
| `Working` | `done` of `total` records are settled                                                                          |
| `Ended`   | `how` is `done`, `canceled`, `refused`, `stopped` or `failed`, and `reason` says why it was refused or stopped |

`done` counts the records that the command changed. `leftOut` groups the others by their reason, with a sentence, a count and the first 50 records of each. `again` has up to 1,000 ids that a new run can take, first those that a canceled run did not reach. `input` has the values that the person typed. `PilasterCancelRun` ends a run. What is done stays done.

A record that somebody else changed, archived or closed to the person is left out with its reason. A command that dies is tried four times within 36 seconds, and then the record counts as failed. A record whose own value does not fit the command counts as failed at once, and the log of the server names the record and the field. So does a record that the server [cannot read any more](storage.md#when-a-check-gets-stricter), and the run names it by its ID to a person who sees every record. The run keeps the values of a rejection of your own for 7 days, so give it IDs and no names. Each record runs through your command by itself, so your policies see one event for each record.

Runs take turns of 40 records on all servers together. When a deploy stops their runner, they [pause for up to 45 seconds](storage.md#where-a-run-stands) and go on. This costs each record that was being sent one of its four attempts, and a [work](#work-that-takes-minutes) one of its own four.

The answer stays for 7 days after the end. Then the server removes the filter, the inputs and the name of the person, and keeps only the `id` of the run.

## Work that takes minutes

`Records.Work` declares an action whose work is a function of yours on the server, such as a report over all items. The person starts it and goes on. The server runs the function in the background and keeps its result for 7 days.

```ts stocktaking.ts
import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import * as Admin from 'pilaster';
import { Records } from './records.ts';
import { SignedIn } from './session.ts';

const Item = Schema.Struct({ id: Schema.String, name: Schema.String, pieces: Schema.Int });

class ItemRecord extends Records.Aggregate('Item', {
	schema: Item,
	right: SignedIn
}) {}

export const StockReport = Records.Work('StockReport', {
	right: SignedIn,
	title: 'Write stock report',
	input: { below: Schema.Int.annotate({ title: 'Fewer pieces than' }) },
	gives: 'file'
});

export class Items extends Records.Resource('Items', {
	from: ItemRecord,
	right: SignedIn,
	title: 'name',
	actions: [StockReport]
}) {}

export const resources = Records.all(Items);
class Stocktaking extends Domain.Model('Stocktaking', resources) {}
export class StocktakingApi extends Domain.Api('StocktakingApi', { model: Stocktaking }) {}

export const StockReportLive = StockReport.toLayer(
	Effect.succeed(({ below }, run) =>
		Effect.gen(function* () {
			const total = yield* run.step('count', Schema.Int, Stream.runCount(run.rows(Items)));
			let read = 0;
			const lines = run.rows(Items).pipe(
				Stream.tap(() => run.progress((read += 1), total)),
				Stream.filter(({ pieces }) => pieces < below),
				Stream.map(({ name, pieces }) => `${Admin.cell(name)},${Admin.cell(pieces)}\n`)
			);
			return { name: 'stock.csv', type: 'text/csv', content: Stream.encodeText(lines) };
		})
	)
);
```

`StockReportLive` stands beside the other layers of the server, with `Layer.provide(StockReportLive)`. TypeScript names a work whose layer is missing. The server also needs [`Records.People`](rights.md#who-a-run-works-for), and a work with `gives: 'file'` needs a [storage](files.md#files-of-a-work).

| Part of `run`                    | What it does                                                                                            |
| -------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `run.rows(Items, filters)`       | a stream of the rows that this person sees now, by their ID, 1,000 at a time                            |
| `run.step(name, schema, effect)` | keeps the answer. After a crash the function starts at the top, and a step that is done answers at once |
| `run.progress(done, of)`         | says how far the work is                                                                                |
| `run.person`                     | the person as they are now                                                                              |

- `right` says who may start the work. The rows need the rights of the resource too, and [Rights](rights.md#what-a-work-reads) has the rules for its fields.
- `gives: 'text'`, the usual one, keeps a text of up to 10,000 bytes. `gives: 'file'` writes `content` into your storage, and nobody has to know the size before.
- `Admin.cell` writes one cell of a CSV file. It quotes each value, and a spreadsheet reads a name such as `=1+1` as a text.
- Give each step of a work a name of its own. The answer of a step stays until 7 days after the end, so let it hold no more than the next steps need. Give a step a new name when a release changes what it answers, or a work that is under way goes on with the old answer.
- A work belongs to no record. For a report about one record, take its ID as an input.
- `id` is the name of the run, so no input can have this name.

A script starts it like a run on many records, and asks for the result when it has ended.

```ts nightly.ts
import * as Effect from 'effect/Effect';
import { StocktakingApi } from './stocktaking.ts';

export const nightlyReport = Effect.gen(function* () {
	const { StockReport, PilasterRunAnswer, PilasterResult } = yield* StocktakingApi.Client;
	const id = 'stock-2027-01-04';
	yield* StockReport({ id, below: 5 });
	yield* PilasterRunAnswer({ id }).pipe(
		Effect.delay('2 seconds'),
		Effect.repeat({ until: ({ stands }) => stands._tag === 'Ended' })
	);
	const result = yield* PilasterResult({ id });
	return result?._tag === 'File' ? result.address : null;
});
```

`PilasterResult` answers with the text, or with the name, the type, the size and an address of the file for 15 minutes. It is `null` for a work without a result, and `Erased` once a record that the work read was [deleted for good](storage.md#delete-a-record-for-good). It answers the person who started the work alone, and only while they have its right and the [rights to what it has read](rights.md#what-a-work-reads). Without one of them it fails with `PilasterResultClosed`. The field `right` names the right of the work, and is `null` when the right to a resource is missing.

The person follows the work in "Your actions", which opens by itself at the start. The bar moves with `run.progress`, and a work that never calls it reads "At work". The person can stop it there. At the end, the same place has the text, or the file with its name, its size and the button "Download". Each press asks for a new address, so the button works for the whole 7 days. When the person loses the right of the work or a right to what it has read, or a record that it read is deleted for good, the text or the file leaves the open panel within 30 seconds.

One work runs at a time on all servers together. The others wait, and actions on many records go beside them. A work without an end holds back the others for up to an hour. Only the person who started it can stop it before.

| What happens                                            | How the work goes on                                                                              |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| the function fails, dies or ends its server             | it starts again after 1, 5 and 30 seconds. After the fourth time the work is `failed` with `Died` |
| it gives no sign for 10 minutes                         | `failed` with `StoodStill`. Each row, each step and each `run.progress` is a sign                 |
| one attempt takes longer than an hour                   | `stopped` with `TookTooLong`, and no other attempt                                                |
| the storage is down                                     | it starts again every 30 seconds, for up to 7 days                                                |
| the storage refuses the file, such as for a wrong key   | `failed` with `StorageRefused` and the answer of the storage                                      |
| the person loses a right or their account               | `stopped` within a few seconds, without a result                                                  |
| a resource that it has read is gone in a new release    | `stopped` with `ListGone`, without a result                                                       |
| the person stops it                                     | `canceled` within three seconds                                                                   |
| a filter reads a field that is hidden from the person   | `refused` with `FieldUnseen` and the name of the field                                            |
| a record that it has read is deleted for good meanwhile | it starts again from the top, without this record                                                 |

The function can run more than once, so a mail or a payment inside of it can go out twice. Put it into a step, and give the other side a key that it knows again, such as the `id` of your report.

## Show an answer once

`answer` keeps the dialog open after the command and shows values with a button to copy each. Use it for an address or a key that a person takes along.

`Admin.NewKey` in `given` makes a secret in the browser. The command gets only the SHA-256 hash of it, and `answer` gets the secret. It is gone after the dialog closes. The browser makes the hash only over `https:` or on `localhost`.

## Save a file after the command

`downloads` turns the reply of a command into an address and a name. The browser saves this file as soon as the command is answered, and it stays on the page. Use it for a file that exists or that your server makes within a second. For a longer one, declare a [work](#work-that-takes-minutes).

```ts labels.ts
import * as Domain from '@alchemy.run/domain';
import * as Schema from 'effect/Schema';
import * as Admin from 'pilaster';
import { SignedIn } from './session.ts';

export class LabelPrinted extends Domain.Event('LabelPrinted', { itemId: Schema.String }) {}

export class PrintLabel extends Domain.Command('PrintLabel', {
	middleware: [SignedIn],
	input: { itemId: Schema.String },
	events: [LabelPrinted],
	reply: { href: Schema.String, name: Schema.String }
}) {}

export class Print extends Admin.Action('Print', {
	command: PrintLabel,
	right: SignedIn,
	on: Schema.Struct({ id: Schema.String, name: Schema.String }),
	title: 'Print label',
	given: { itemId: 'id' },
	downloads: ({ href, name }) => ({ href, name })
}) {}
```

- The file opens once for each run of the action. A second try after a lost answer, a reload and the back button open nothing again.
- Domain keeps the reply [for 30 days](storage.md#copies-that-live-longer), and whoever has the address opens the file. So reply with an address that ends by itself, such as a signed one for 15 minutes.
- Each address, also one on the host of the panel, has to answer with `Content-Disposition: attachment; filename="…"`. The browser takes the name of the file from there, and a message about the file uses the `name` of the reply.
- When an address is empty, leads to the panel itself, or answers with a page or an error in place of a file, a message says that the file could not be opened. The command stays done.
- An action with `many: true` cannot have `downloads`, and the panel does not start with both.

## Open a page after the command

`opens` turns the reply of a command into the page that the person will stand on, such as the invoice that an order has made. The dialog closes, the page changes, and the message "O-7 invoiced" stands on the new page.

```ts invoice-order.ts
import * as Domain from '@alchemy.run/domain';
import * as Schema from 'effect/Schema';
import * as Admin from 'pilaster';
import { SignedIn } from './session.ts';

export class OrderInvoiced extends Domain.Event('OrderInvoiced', { orderId: Schema.String }) {}

export class InvoiceOrder extends Domain.Command('InvoiceOrder', {
	middleware: [SignedIn],
	input: { orderId: Schema.String },
	events: [OrderInvoiced],
	reply: { invoiceId: Schema.String }
}) {}

export class Invoice extends Admin.Action('Invoice', {
	command: InvoiceOrder,
	right: SignedIn,
	on: Schema.Struct({ id: Schema.String, code: Schema.String }),
	title: 'Invoice order',
	given: { orderId: 'id' },
	done: 'invoiced',
	opens: ({ invoiceId }) => ({ resourceName: 'Invoices', id: invoiceId })
}) {}
```

| Reply of `opens`         | What the person will see                                                                                                                                        |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `{ resourceName, id }`   | the record                                                                                                                                                      |
| `{ resourceName, lens }` | the [lens](lenses.md)                                                                                                                                           |
| `{ page }`               | the [page](pages.md)                                                                                                                                            |
| `{ title, href }`        | an address of the panel, such as `/invoices?state=open`. An address outside becomes a link in the dialog, because a browser stops a window that opens by itself |
| `undefined`              | the page that they are on, for example when the command made several records                                                                                    |

- The panel reads the record first and waits for the events of the command. When this person may not see the record, the message stands and the page stays.
- A record that another process makes after the command can be missing at this moment, and the page stays. Let the command make the record itself.
- The page opens once for each run of the action, also when the answer arrives with the second send. A reload runs nothing again.
- "Back" leads to the place of the press, with its filters and its page. After an action with `removes: true` it leads to the list.
- A person who has gone to another page meanwhile stays there. When they have typed into a form, the panel asks before it leaves.
- "Create another" and "Save and keep editing" leave the person in the form.
- "Undo" in the message takes the command back, and the person stays on the page that opened. A record that the undo archives then says so above its fields.
- An action with `many: true` or `answer` cannot have `opens`, and the panel does not start with both.

### After a new record

The action that creates a record leads to it without `opens`. It needs `saves`, which tells the panel the ID.

| Where the person creates it         | Where they will stand         | "Open" in the message |
| ----------------------------------- | ----------------------------- | --------------------- |
| a form with the shape `page`        | the page of the new record    | no                    |
| a dialog, a panel or the calendar   | the list or the calendar      | yes                   |
| the page of another record          | the page of that other record | yes                   |
| a form with "Create another" ticked | the empty form                | yes                   |

- "Open" appears once the record can be read, and it stays for 10 seconds. A person who may not see the new record gets no "Open", and a form of a page leads them back to the list.
- A form of a page stays until the record can be read, and so does its message. When the read fails or takes longer than 30 seconds, the person will stand in the list with the message.
- "Back" on the new record leads to the list.
- An `opens` of your own decides instead. When it answers `undefined`, the person stays on the page that they are on.
- `Ctrl S` or `Cmd S` creates the record, as it saves one in "Edit".
