# Calendars

A calendar shows the records of a resource in time, such as the visits of a repair service. A person sees a day, a week or a month, opens a record from there, adds one on free time and moves one to another time. The calendar stands under its resource in the menu.

## Declare a calendar

A resource gets a calendar with the option `calendar`. It names the two times of a record. This is `visits.ts`:

```ts visits.ts
import * as Schema from 'effect/Schema';
import * as Admin from 'pilaster';
import { Records } from './records.ts';
import { SignedIn } from './session.ts';

const Van = Schema.Struct({
	id: Schema.String,
	name: Schema.String.check(Schema.isNonEmpty()),
	seats: Schema.Int
});

export class VanRecord extends Records.Aggregate('Van', { schema: Van, right: SignedIn }) {}

const time = Schema.Number.annotate({ admin: { kind: 'dateTime' } });

const Visit = Schema.Struct({
	id: Schema.String,
	customer: Schema.String.check(Schema.isNonEmpty()),
	starts: time,
	ends: time,
	vanId: Schema.String.pipe(Admin.refersTo(() => VanRecord.schema)),
	state: Schema.Literals(['asked', 'planned', 'cancelled'])
});

export class VisitRecord extends Records.Aggregate('Visit', { schema: Visit, right: SignedIn }) {}

export class Vans extends Records.Resource('Vans', {
	from: VanRecord,
	right: SignedIn,
	title: 'name',
	note: ({ seats }) => `${seats} seats`
}) {}

export class Visits extends Records.Resource('Visits', {
	from: VisitRecord,
	right: SignedIn,
	title: 'customer',
	calendar: {
		start: 'starts',
		end: 'ends',
		beside: 'vanId',
		name: ['customer'],
		outlined: { state: ['asked'] },
		where: { state: ['asked', 'planned'] }
	}
}) {}
```

Each van has a colour and a column of its own in the day. A visit that a customer asked for has an outline, and a cancelled one is left out.

## Options

`start` and `end` are required.

| Option     | What it sets                                                                                               | Without it                  |
| ---------- | ---------------------------------------------------------------------------------------------------------- | --------------------------- |
| `start`    | the field with the time a record begins                                                                    |                             |
| `end`      | the field with the time it ends                                                                            |                             |
| `beside`   | a relation to one record. Its records stand side by side in a day, each with a colour                      | one column and one colour   |
| `name`     | the fields that may name a record. The first one with a value names it, the next one is beside or below it | the `title` of the resource |
| `outlined` | the values of a field that give a record an outline                                                        | no outline                  |
| `where`    | the values of a field that a record needs to be in the calendar                                            | every record                |
| `title`    | the heading and the entry in the menu                                                                      | `Calendar`                  |

`start` and `end` always have a value. The start stops at a field that can be empty, because a record without an end would be in the list and in no week.

`start`, `end` and the fields of `where` need no entry in `filters` or `sorts`. A caller of the Api may then filter the list by them and sort it by `end`. The server adds an index for `end` at its next start. The table stays as it is, and `version` too.

`note` is an option of the resource that `beside` refers to. It writes a short text about a record, such as "3 seats". A person reads it in the head of a day and in the card of a record. The note is left out for a person when a rule hides one of the fields it reads. A note that reads a list of references, such as the members of a room, is left out for everybody, because some of them may be out of a person's sight.

A resource [with queries of your own](dashboards.md#a-resource-with-queries-of-your-own) answers the calendar with its list query. This query needs filters for `start`, `end` and the fields of `where`, and the sort by `end`. When the query ignores a filter, the page of the calendar stays empty, and the console of the browser names the filter.

## What a person does there

A person takes a day, a week or a month, and steps to the next one. They tick the records of `beside` that they want to see. Each tick has the [`subtitle`](resources.md#tell-two-records-of-one-name-apart) of its record below the name. Of more than 50 such records, the first 50 have it at the tick and at the head of a day, and a search beside the calendar shows it at each tick that it finds. The browser keeps the ticks and the view for their next visit.

A record of 24 hours or more stands above the hours, and so does one that covers a whole day. It is a bar with the first two fields of `name` and the name of its record of `beside`, such as "Bella, Emil Diehl, Box 1". A block in the hours has one more line when it is high enough: in a week the record of `beside`, and otherwise the second field. The card of each record has both. Two records at the same time stand side by side. The times are those of the zone of the browser, and the corner of the grid names it. The hours read "2 PM" or "14:00", as [the region of the browser](fields.md) writes them.

A click on a record opens a card with the fields of `list` and the [actions](actions.md) that the person may run. The calendar reads its records again after a change, when the person comes back to the tab, and once a minute.

A week shows up to 1,000 records. When it has more, each of its days says that some are missing, and fewer ticks show all of them. These days take no new record on their free time.

| Key           | What it does                            |
| ------------- | --------------------------------------- |
| `j` or `n`    | goes to the next day, week or month     |
| `k` or `p`    | goes to the one before                  |
| `t`           | goes to today                           |
| `d`, `w`, `m` | shows the day, the week or the month    |
| `g`           | goes to the small month beside the grid |
| the arrows    | go from one record to the next          |
| `Enter`       | opens the card, `Esc` closes it         |
| `c`           | opens the form of a new record          |
| `e`           | edits the record                        |
| `Space`       | lifts the record, to move it            |
| `Delete`      | removes or archives the record          |

A person turns off all keys with one letter with a switch in the list behind `?`. The menu under their name has this list as "Keys".

## Add a record

A click on free time opens a small form for one hour. A person who draws over the hours chooses the length. The button "New visit" and the key `c` open the form for the next half hour.

The small form asks for `start`, `end`, `beside` and the fields of `name`. It also asks for each other input of the [action that creates a record](actions.md) that needs a value and has none. A changed day or start keeps the length. An end before the start is on the next day.

"More options" opens the whole form with everything the person typed. "Cancel" there leads back to the same days. Both forms ask before they throw away what a person typed.

## Move a record

A person drags a record to another time. In a day they also drag it to another record of `beside`. The lower edge of the block changes the end. On a phone, a finger that rests on a record lifts it. The block goes in steps of 15 minutes, and `Esc` puts it back.

With the keyboard, `Space` lifts the record that has the focus, and `Enter` or `Space` puts it down:

| Key                  | What it does to the lifted record                        |
| -------------------- | -------------------------------------------------------- |
| `↑`, `↓`             | moves it by 15 minutes                                   |
| `←`, `→`             | moves it to the day or the record of `beside` next to it |
| `Shift` and `↑`, `↓` | changes its end by 15 minutes                            |
| `Esc`                | puts it back                                             |

A move runs the action to edit with `start`, `end` and `beside`. So this action has to ask for these three inputs. The start stops when it leaves one out. A resource without an action to edit has a calendar that only shows records. When the action asks for another value that a person has to fill in, such as a reason, no record moves, and `e` opens the form.

The length of a record stays the same over a change of the clock. A record above the hours moves by whole days. A time that the clock skips becomes the next one that exists.

After a move, a message has "Undo" for 10 seconds. `Ctrl Z` does the same, also while the move is still being saved. A move counts from what the person saw when they began it. So a change that somebody else made to the same fields meanwhile stays, and the person reads who made it. When the server refuses the move, the block goes back, and the person reads the reason of the [refusal](actions.md) beside it. When no answer arrives, the block goes back too, and "Try again" sends the same move once more. It counts once.

### One visit at a time

A calendar takes two visits of one van at the same time. For one at a time, let the visit [offer the vans that are free](fields.md#free-between-two-times) between its two times. The server asks again at each save, also after a move. Two people who save at the same moment can both get the van.

## The address

The calendar of `Visits` has the address `/visits/calendar`. A person sends it to somebody, who then sees the same days and the same ticks:

| Address                                                 | The calendar has                                     |
| ------------------------------------------------------- | ---------------------------------------------------- |
| `/visits/calendar`                                      | today, with the view and the ticks of the last visit |
| `/visits/calendar?view=week&day=2026-12-28`             | this week with every van                             |
| `/visits/calendar?view=day&day=2026-12-28&vanId=v1`     | this day with one van                                |
| `/visits/calendar?view=month&day=2026-12-28&without=v1` | this month with every other van                      |

`view`, `day` and `without` belong to the address, so the field of `beside` needs another name.

## Who sees a calendar

A person sees the records that they also see in the list, with the same values. `sees` and `access` of the [aggregate](rights.md#which-records-a-person-sees) hold in both.

- The calendar is absent for a person without the right to read the list.
- It is absent for a person from whom `access` may hide `start`, `end`, `beside` or a field of `where`. The place of a record would tell its value.
- A hidden field of `name` is skipped, and a hidden field of `outlined` draws no outline.
- A field of `name` is also skipped when the record it refers to was [deleted for good](storage.md#delete-a-record-for-good). The card shows that field as "Deleted".

The address then says that the page does not exist.

The calendar offers a change only to a person who may make it:

- Free time, the button and `c` need the right of the action that creates a record.
- A record moves when its action to edit is open for the person, and `start` and `end` too.
- A record stays with its record of `beside` when that field is locked, and it still moves in time.
- `e` and `Delete` run the same actions as the card. Without the right they do nothing.

The server checks each change again.

## The grid on a page of your own

`TimeGrid` and `MonthGrid` of `pilaster/shadcn` draw records of any source on a [page of your own](pages.md). `blocksOn` puts the records of a day side by side, and `barsIn` finds those that stand above the hours. This is `shifts.ts`, a week with two shifts:

```ts shifts.ts
import * as Schema from 'effect/Schema';
import { UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { barsIn, blocksOn, daysIn, headOn, TimeGrid, type CalendarEntry } from 'pilaster/shadcn';

const shifts: readonly CalendarEntry[] = [
	{
		id: 'early',
		title: 'Ada',
		from: new Date(2026, 11, 28, 8).getTime(),
		to: new Date(2026, 11, 28, 14).getTime(),
		color: 1
	},
	{
		id: 'late',
		title: 'Grace',
		from: new Date(2026, 11, 28, 13).getTime(),
		to: new Date(2026, 11, 28, 20).getTime(),
		color: 2
	}
];

const Message = UiSchema.TaggedEnum({
	OpenedShift: { id: Schema.String },
	OpenedDay: { day: Schema.String }
});

export const ShiftsPage = Html.component({
	name: 'ShiftsPage',
	props: Schema.Struct({ person: Schema.String }),
	model: Schema.Struct({ said: Schema.String }),
	message: Message
}).make({
	init: () => ({ said: '' }),
	update: {
		OpenedShift: ($, { id }) => ({ said: `You opened the shift ${id}.` }),
		OpenedDay: ($, { day }) => ({ said: `You opened ${day}.` })
	},
	view: (h, { said }) => {
		const days = daysIn('week', '2026-12-28');
		return h.div.class('flex h-full flex-col gap-3').children(
			h.p.attr('role', 'status').children(said),
			h.div.class('min-h-0 flex-1').children(
				TimeGrid(h, {
					label: 'Shifts of this week',
					zone: { short: 'CET', long: 'Central European Time' },
					columns: days.map((day) => ({
						key: day,
						day,
						head: headOn(day),
						blocks: blocksOn(day, shifts)
					})),
					bars: barsIn(days, shifts),
					now: Date.now(),
					onOpen: ({ id }) => Message.OpenedShift({ id }),
					onDay: ({ day }) => Message.OpenedDay({ day })
				})
			)
		);
	}
});
```

Five more options of `TimeGrid` let a person change something:

| Option    | What it does                                                                            |
| --------- | --------------------------------------------------------------------------------------- |
| `onMove`  | gets `id`, `from`, `to` and `column` after a move. An entry takes part with `moves`     |
| `onLift`  | gets the `id` of an entry when a person takes hold of it                                |
| `onNew`   | gets `from`, `to` and `column` of the free time a person chose                          |
| `entered` | draws a new entry that has no record yet                                                |
| `onKey`   | gets each other key that a person presses on an entry, and returns a message or nothing |

An entry with `moves: 'anywhere'` goes to every column. One with `moves: 'in time'` stays with its person or room. A column with `closed: true` offers no free time.

A column with the head `{ name, note, color }` stands for a person or a room in place of a day. `color` is a number from 1 to 6. The colours are `--calendar-1` to `--calendar-6` in the styles of the admin, with one value for light and one for dark.
