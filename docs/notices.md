# Notices

A notice tells one person, or everybody with a right, that something happened: "The blue mug runs low". Any code of your server sends one. Each person reads and removes it for themselves, on every device.

## Send one

`Records.Notices` is a service of your model. This policy sends a notice when the stock of a mug falls to five:

```ts mugs.ts
import * as RpcMiddleware from 'effect/rpc/RpcMiddleware';
import * as Schema from 'effect/Schema';
import { Records } from './records.ts';
import { SignedIn, type CurrentPerson } from './session.ts';

export class NotAllowed extends Schema.TaggedError<NotAllowed>()('NotAllowed', {}) {}

export class MayPurchase extends RpcMiddleware.Service<MayPurchase, { requires: CurrentPerson }>()(
	'MayPurchase',
	{ error: NotAllowed }
) {}

const Mug = Schema.Struct({
	id: Schema.String,
	name: Schema.String.check(Schema.isNonEmpty()),
	stock: Schema.Int,
	deliveredOn: Schema.String
});

export class MugRecord extends Records.Aggregate('Mug', {
	schema: Mug,
	right: MayPurchase
}) {}

export class Mugs extends Records.Resource('Mugs', {
	from: MugRecord,
	right: SignedIn,
	title: 'name'
}) {}
```

```ts low-stock.ts
import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import { MayPurchase, MugRecord, Mugs } from './mugs.ts';
import { Records } from './records.ts';

const resources = Records.all(Mugs);

class LowStock extends Domain.Policy('LowStock', {
	from: MugRecord,
	on: [MugRecord.Created, MugRecord.Updated]
}) {}

const LowStockLive = LowStock.toLayer(
	Effect.map(Records.Notices, (notices) => ({ event }) => {
		const { id, name, stock, deliveredOn } = event.record;
		return stock > 5
			? Effect.void
			: notices.send({
					id: `low-${id}-${deliveredOn}`,
					to: MayPurchase,
					text: `${name} runs low`,
					opens: { resourceName: 'Mugs', id }
				});
	})
);

export class Kitchen extends Domain.Model('Kitchen', {
	...resources,
	policies: [...resources.policies, LowStock]
}) {}

export const KitchenLive = resources.guards.pipe(
	Layer.provideMerge(Kitchen.layer(Layer.provideMerge(LowStockLive, resources.layer)))
);
```

`resources.layer` gives the service to the code inside your model, as to `LowStockLive` here. `resources.guards` gives it to the code around the model, such as a job at night:

```ts nightly.ts
import * as Effect from 'effect/Effect';
import { Records } from './records.ts';

export const remindOfStocktaking = (month: string) =>
	Effect.flatMap(Records.Notices, (notices) =>
		notices.send({
			id: `stocktaking-${month}`,
			to: { person: 'ada' },
			text: 'The stocktaking is due on Friday',
			opens: { page: 'Stocktaking' }
		})
	);
```

| Field   | Meaning                                                                                             |
| ------- | --------------------------------------------------------------------------------------------------- |
| `id`    | the name of the event that the notice tells, with up to 500 characters                              |
| `to`    | a right, such as `MayPurchase`, or `{ person: 'ada' }` with the `id` of a person                    |
| `text`  | one sentence. After 200 letters it ends with "…"                                                    |
| `opens` | what a press on the notice will open: a record, a [lens](lenses.md) or a [page](pages.md). Optional |

`opens` takes `{ resourceName, id }` for a record, `{ resourceName, lens }` for a lens, and `{ page }` for a page, each with the name that you declared.

`send` fails when the model lacks the right, the resource or the lens, and the sentence names it. A right counts when a resource, an action, a lens or a work of `Records.all` asks for it. A policy that fails runs again, so try each notice once in a test.

Your model needs `sagas` of `Records.all`, which deletes the old notices. Without it, `send` fails and names what to add.

## Choose the id

A second notice with an `id` that is taken is dropped, and the text of the first one stays. A policy can run twice, and it still tells once.

So the `id` names the event. The mug above falls to five, and then to four. Both events give `low-mug-2026-05-01`, and one notice goes out. After the next delivery the date is another one, so the next low stock tells again. With the `id` `low-mug`, the second time would stay silent for up to 92 days. When you tell several people one by one, put the `id` of each person into it.

## Who reads it

The server decides when a person looks, with the rights that they have at this moment. Somebody who gets the right tomorrow finds the notices of the last 90 days. Somebody who lost it has neither the notice nor its number.

| `opens`                                | Who reads the notice, among the people in `to`                                |
| -------------------------------------- | ----------------------------------------------------------------------------- |
| a record                               | who may open this record and [sees](rights.md#which-records-a-person-sees) it |
| a lens                                 | who may use this lens                                                         |
| a page, or nothing                     | everybody                                                                     |
| a record or a lens that the model lost | nobody                                                                        |

**The text goes to everybody who reads the notice.** The server does not check what it says. Name no value there that some of these people may not see, such as a hidden field.

A resource made with `Admin.Resource` is unknown to the server. Add `unchecked: true` beside its `resourceName` and `id`, and everybody in `to` reads the notice.

`PilasterPulse` answers the number of unread notices of the person who asks. With `notices: true` it answers the notices too. The number stops at 100.

The server looks at the newest 1,000 to the person alone and at the newest 1,000 to all their rights, of the last 90 days. A notice that this person removed leaves room for an older one. A notice about a record that they do not see takes up a place among the 1,000.

## Where a person reads it

The menu has a bell at its top as soon as your API serves `Records.all`. The bell shows the number of unread notices, and "99+" from 100 on. On a phone, the button of the menu has a dot while something is unread. A new notice arrives within 30 seconds.

A press on the bell opens the list, newest first. A person can:

- press a notice, which will open what it is about and mark it as read
- mark one notice or all of them as read
- remove one notice, or all that are read

| `opens`                    | The link under the text                                                                 |
| -------------------------- | --------------------------------------------------------------------------------------- |
| a record                   | "Open the repair", with the `noun` of the resource                                      |
| a lens or a page           | "Open Due this week", with its title                                                    |
| a run                      | "Download the file", or "Show it in Your actions"                                       |
| nothing that they may open | no link. The page of the admin decides this with the `holds` and the pages of its panel |

"Mark all as read" marks the notices in the open list. One that arrives meanwhile stays unread. The other devices of this person follow within 30 seconds.

When the server does not confirm a step after four tries, the list shows the old state again and says so.

## How long it stays

The table `pilaster_notices` keeps a notice for 91 to 92 days. Then the server deletes it, also after a restart, and also when your project sends no other.

| Event                                                                             | What goes                                                                               |
| --------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| a record is [deleted for good](storage.md#delete-a-record-for-good)               | each notice that opens this record or one of its [links](resources.md#link-two-records) |
| a policy sends a notice about this record later                                   | this notice at once. The log has its `id`                                               |
| `Records.Desk.forget(id)`, when [a person leaves](rights.md#when-a-person-leaves) | each notice to this person, and what they had read or removed                           |

**A notice that opens no record keeps its text for up to 92 days,** whatever is deleted meanwhile, because nothing connects the two. The same holds for a notice with a lens, a page or `unchecked: true`, and for a record that is not the one in `opens`.

So name the record in `opens`, and leave the names of people out of the text and the `id`. "A refund waits for you" that opens the case tells the same as "Ada Smith waits for her refund".

## What the admin sends itself

| When                                                                                                | To whom                   |
| --------------------------------------------------------------------------------------------------- | ------------------------- |
| a [work](actions.md#work-that-takes-minutes) is ready                                               | the person who started it |
| a run on many records, an import or a work ends after more than ten seconds, and nobody canceled it | the person who started it |

These notices say the title of the action and how many records are done. They name no record. They open the run for the seven days that the server keeps it.
