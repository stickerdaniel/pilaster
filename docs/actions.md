# Actions

A record of `Records.Aggregate` has actions to create, edit and archive it. An action of your own runs a command, such as stopping a coupon.

## A command of your own

The command takes the `id` of the record and what the person types. Its rule in `decide` answers with the fields that change, or with a rejection.

Here only the command changes `state` and `reason`. Both have a first value, and `access` closes them, so the form for a new coupon does not ask for them. The input of the command has a name of its own, `because`, since a command that takes a closed field is refused.

```ts coupons.ts
import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import * as Admin from 'admin-panel';
import { RecordArchived, RecordMissing, snapshotOf } from 'admin-panel/domain';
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

The admin answers with `RecordMissing` for a record that the person may not see, and with `RecordArchived` for an archived one. Without `RecordArchived` in `rejects`, the command runs on an archived record too. A schema with a [check over several fields](resources.md#check-several-fields-together) needs `RecordUnfit` from `admin-panel/domain` in `rejects` as well. The server names a missing one when it starts.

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
	text: ({ code }) => `Nobody can use ${code} any more.`,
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
| `text`              | the question in the dialog                                                                                            |
| `done`              | the last word of the success message, such as `stopped` in "T-1 stopped"                                              |
| `tells`             | the second line of that message, a function of the reply                                                              |
| `danger`            | the red button                                                                                                        |
| `submit`, `dismiss` | the words on the two buttons, `title` and "Cancel" without them                                                       |
| `refusals`          | a sentence for each rejection. `at` names the input it stands at, and `current` the values that the record has now    |
| `suggests`          | a first value for one input, made from the others                                                                     |
| `shows`             | the fields of the record that stand in the form without an input                                                      |
| `sections`          | the inputs in groups, as in a resource                                                                                |
| `saves`             | the record in the reply, so that the page shows it at once                                                            |
| `removes`           | `true` when the record is gone after the command                                                                      |
| `shape`             | `dialog`, `panel` or `page`. Without it, the inputs and their sections decide                                         |

TypeScript refuses a name in `given`, `when` or `refusals` that the command or the record does not have.

The page of a record shows your actions in the order of `actions`. On a window under 1100 px, the first two of them are in one row, and the others are in a menu with Edit and Archive.

## Say why an action is not possible

`blockedBy` answers with a rejection of the command. The action stays in the menu with its reason, and nobody can open it.

`during` gives the action a time, as milliseconds in `from` and `until`. The action comes and goes at these times without a reload.

```ts sales.ts
import * as Domain from '@alchemy.run/domain';
import * as Schema from 'effect/Schema';
import * as Admin from 'admin-panel';
import { RecordArchived, RecordMissing, snapshotOf } from 'admin-panel/domain';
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

## Show an answer once

`answer` keeps the dialog open after the command and shows values with a button to copy each. Use it for an address or a key that a person takes along.

`Admin.NewKey` in `given` makes a secret in the browser. The command gets only the SHA-256 hash of it, and `answer` gets the secret. It is gone after the dialog closes. The browser makes the hash only over `https:` or on `localhost`.
