# Fields

The schema of a field decides how a person sees it and how they enter it.

## From the schema

| Schema                                                        | In the form                                 |
| ------------------------------------------------------------- | ------------------------------------------- |
| `Schema.String`                                               | one line of text                            |
| `Schema.String.check(Schema.isMaxLength(80))`                 | one line, with the characters that are left |
| `Schema.Int`, `Schema.Number`                                 | a number                                    |
| `Schema.Number.check(Admin.isDecimal(2))`                     | a number with at most two decimals          |
| `Schema.Boolean`                                              | a checkbox                                  |
| `Schema.NullOr(Schema.Boolean)`                               | a choice of yes, no and nothing             |
| `Schema.Literals(['open', 'closed'])`                         | a choice, with words made from the values   |
| `Admin.Choice({ open: 'Open for all' })`                      | a choice, with your own words               |
| `Admin.Choices({ store: 'Store', web: 'Web shop' })`          | several choices                             |
| `Admin.Tags({ most: 5 })`                                     | tags, with the words that are in use        |
| `Admin.Markup()`                                              | HTML in a field with several lines          |
| `Admin.Url()`                                                 | the address of a page                       |
| `Admin.Email()`                                               | an email address                            |
| `Admin.Slug({ from: 'name' })`                                | a slug that follows another field           |
| `Admin.Code({ language: 'json' })`                            | code with a number for each line            |
| `Admin.Country()`                                             | a search for a country                      |
| `Admin.Money('EUR')`                                          | an amount with the sign of its currency     |
| `Admin.Address()`                                             | five inputs that the browser can fill       |
| `Admin.Entries({ most: 50 })`                                 | rows with a key and a value                 |
| `Schema.String.pipe(Admin.refersTo(() => Room))`              | a search for another record                 |
| `Schema.Array(Schema.String.pipe(Admin.refersTo(() => Tag)))` | a search for several other records          |
| `Schema.NullOr(...)`                                          | the same input, marked as optional          |

## From an annotation

`admin` in an annotation says what the schema alone does not.

| Annotation                              | In the form                           | Stored as                             |
| --------------------------------------- | ------------------------------------- | ------------------------------------- |
| `{ kind: 'longText' }`                  | several lines                         | a string                              |
| `{ kind: 'markdown' }`                  | a text with headings, lists and links | a string of Markdown                  |
| `{ kind: 'date' }`                      | a day                                 | a string such as `2027-01-31`         |
| `{ kind: 'dateTime' }`                  | a day and a time                      | a number, the milliseconds since 1970 |
| `{ kind: 'time' }`                      | a time of the day                     | a string such as `09:30`              |
| `{ kind: 'duration', unit: 'minutes' }` | a length such as `1 h 30 min`         | a number in the unit                  |

A person reads and types a day with a time in the time zone of their browser. The form names it at the input, such as "Taipei time".

Days and times follow the region of the browser, and the words stay English. A browser set to German or British English shows "11 Dec 2026, 07:45", and one set to US English shows "Dec 11, 2026, 7:45 AM". A browser whose language names no region gets the form of the region where most people speak it. Each calendar begins its week with Monday.

Four annotations change the look of a value alone:

- `{ as: 'id' }` adds a button to copy it.
- `{ as: 'badge', variants }` colours a choice. A variant is `secondary`, `success`, `warning` or `destructive`.
- `{ as: 'ago' }` shows how long ago a time was.
- `{ as: 'person' }` shows a related person with their initials.

More annotations help a person to fill in the form:

- `title` is the label. Without it, the label is made from the name of the field. In a relation, it stands before `refersTo`: `Schema.String.annotate({ title: 'Room' }).pipe(Admin.refersTo(() => Room))`.
- `admin.help` is a sentence below the input.
- `admin.whenEmpty` is the text in place of an empty value.
- `admin.follows` names the fields that decide which records a person can choose. It needs a [resource with queries of your own](dashboards.md#a-resource-with-queries-of-your-own), which read their values. On a `Records.Aggregate`, [`offers`](#offer-only-the-records-that-fit) has these fields and the condition, so the start stops at `admin.follows` and names the field.
- `Admin.lasting('The guests got a mail with the new day.')` is for a change that no ["Undo"](actions.md#take-back-a-change) can take back. The form shows the sentence below the changed value before the save, and the message after the save has it in place of the button. "Go back to this" in the history still offers the former value.

A person who misses a record in a relation [creates it on the way](#create-a-missing-record).

```ts rooms.ts
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import * as Admin from 'pilaster';

const Languages = Admin.Languages({ en: 'English', de: 'German' });

export const Room = Schema.Struct({
	id: Schema.String.annotate({ admin: { as: 'id' } }),
	name: Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(60)),
	status: Schema.Literals(['open', 'closed']).annotate({
		admin: { as: 'badge', variants: { open: 'success' } }
	}),
	opensAt: Schema.NullOr(Schema.String).annotate({
		title: 'Opening time',
		admin: { kind: 'time', whenEmpty: 'Open all day', help: 'Leave it empty for all day.' }
	}),
	opensOn: Schema.String.annotate({ admin: { kind: 'date' } }).pipe(
		Admin.lasting('The guests got a mail with the new day.')
	),
	longestBooking: Schema.Int.annotate({ admin: { kind: 'duration', unit: 'minutes' } }).pipe(
		Schema.withDecodingDefaultKey(Effect.succeed(120))
	),
	title: Languages.text(Schema.String.check(Schema.isMaxLength(60))),
	description: Languages.text(Schema.String.annotate({ admin: { kind: 'markdown' } }))
});
```

`Schema.withDecodingDefaultKey` gives a new record its first value, here 120 minutes. A record from before the field existed gets the same value.

## Offer the texts in use

`offersUsed` offers the texts of other records while a person types, so "Berl" finds "Berlin". The field stays free text, and a person can write something new at any time.

```ts guests.ts
import * as Schema from 'effect/Schema';

export const Guest = Schema.Struct({
	id: Schema.String,
	name: Schema.String.check(Schema.isNonEmpty()),
	city: Schema.String.annotate({ admin: { offersUsed: true } })
});
```

- The offers come after a short pause in the typing, at most eight, and the most used text stands first. The arrows mark one and Enter takes it. With none marked, Enter sends the form with the text as typed.
- Capital and small letters are the same, and a match can be anywhere in the text. "Koln" finds no "Köln", as in the search of the list.
- The offers come from the records that the person may see and that are not archived. [What the offers tell](rights.md#what-the-offers-of-a-field-tell) has the rules for hidden records. A person who may not open the list gets no offers.
- A person for whom a [rule](rights.md#which-fields-a-person-sees) may hide the field, in all records or in some, types it without offers.
- An [action](actions.md) that asks for the field offers the same texts. A [link](resources.md#link-two-records) offers the texts of its own fields, from the links whose two records the person sees.
- The start refuses the word on a field of a part or of a nested `Schema.Struct`, also in the input of an action, on a text in several languages and on anything but one line of text. A [resource with queries of your own](dashboards.md#a-resource-with-queries-of-your-own) needs `choices` in its reads and answers there with the texts.

## Several choices and tags

Both fields store a list of texts. A form sends an empty list when a person takes nothing.

```ts products.ts
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import * as Admin from 'pilaster';

export const Product = Schema.Struct({
	id: Schema.String,
	name: Schema.String.check(Schema.isNonEmpty()),
	soldIn: Admin.Choices({ store: 'Store', web: 'Web shop', fair: 'Fair' }).annotate({
		admin: { help: 'Where customers find it.' }
	}),
	tags: Admin.Tags({ most: 5 }).pipe(Schema.withDecodingDefaultKey(Effect.succeed([])))
});
```

- `Admin.Choices` shows up to 6 values as checkboxes. With 7 or more, a person searches the values and sees the chosen ones above the list. Lists, pages, forms and the history name the values in the order of the declaration.
- `Admin.Tags` takes words that a person types, with Enter or by leaving the field, and `most` limits their number. The form offers the words of the records that the person may see and that are not archived. A new word is offered after the save.
- The history names what changed: `Sold in: Store added`.
- A list can be a column, part of the search and a [filter](resources.md#filter-a-list), and it has no sorting. The filter finds each record that has one of the chosen values. For tags it offers the words in use.

## Addresses, slugs, code, countries and money

```ts suppliers.ts
import * as Schema from 'effect/Schema';
import * as Admin from 'pilaster';

export const Supplier = Schema.Struct({
	id: Schema.String,
	name: Schema.String.check(Schema.isNonEmpty()),
	slug: Admin.Slug({ from: 'name' }).check(Schema.isMaxLength(60)),
	website: Schema.NullOr(Admin.Url()),
	contact: Admin.Email(),
	country: Admin.Country(),
	deliveryFee: Schema.NullOr(Admin.Money('EUR')),
	import: Admin.Code({ language: 'json' })
});
```

| Field           | Stored as                      | A person                                                                     |
| --------------- | ------------------------------ | ---------------------------------------------------------------------------- |
| `Admin.Url`     | a string                       | opens the page in a new tab. The address starts with `https://` or `http://` |
| `Admin.Email`   | a string                       | opens their mail program, or copies the address                              |
| `Admin.Slug`    | a string such as `spare-parts` | gets it from the name of a new record, and can type another one              |
| `Admin.Code`    | a string                       | reads and writes lines of a fixed width. Tab moves on to the next input      |
| `Admin.Country` | two letters such as `DE`       | finds a country by its name in the language of the page                      |
| `Admin.Money`   | a number such as `12.5`        | reads the sign and the decimals of the currency in the language of the page  |

- The slug of a stored record is locked, and a button beside it opens it. It has the letters from a to z, digits and single hyphens. An accent goes, so `Küche` becomes `kuche`, and `ß` becomes `ss`. Letters of other scripts and emoji go as well. When nothing is left, a person types the slug.
- `from` can name a text in several languages. The slug takes the first language that has a text.
- The admin does not check code, and shows it without colours. Give the schema a check of your own when the code has to be valid.
- An amount can be typed or pasted as `12,50`, `12.50` or `1.234,56 €`. The form refuses `1,234` in euros, because it can mean two amounts.
- A phone shows a pad of digits for an amount that starts at 0 or more, such as `Admin.Money('EUR').check(Schema.isGreaterThanOrEqualTo(0))`. Every other amount can be negative, and gets the keyboard with a minus.
- A field has one currency. When each record has its own, store the amount as a number with `Admin.isDecimal(2)`, and the currency as an `Admin.Choice` beside it.
- `Languages.text` takes `Admin.Code`. An address, a slug or a country is the same in every language, so it stands beside the texts.
- When a field with old values gets one of these kinds, the old values stay readable, and an address that does not fit is shown as a text. The check holds for each new value, also for one that an action of your own works out. `Admin.Money('EUR')` refuses a price with three decimals, so round it in `decide`. A handwritten event keeps the check, so take its record from `snapshotOf`.

## Postal addresses, keys and values

`Admin.Address()` keeps a postal address in one field. `Admin.Entries` keeps a list of keys and values that a person makes up, such as the labels of a crate.

```ts depots.ts
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import * as Admin from 'pilaster';
import { Records } from './records.ts';
import { SignedIn } from './session.ts';

const Depot = Schema.Struct({
	id: Schema.String,
	name: Schema.String.check(Schema.isNonEmpty()),
	address: Admin.Address(),
	billing: Schema.NullOr(Admin.Address())
		.annotate({ title: 'Address for bills' })
		.pipe(Schema.withDecodingDefaultKey(Effect.succeed(null))),
	labels: Admin.Entries({ most: 50 })
}).check(
	Schema.makeFilter(({ address }) =>
		address.country === 'DE' && !/^\d{5}$/.test(address.postalCode)
			? { path: ['address', 'postalCode'], issue: 'A German postal code has five digits.' }
			: undefined
	)
);

export class DepotRecord extends Records.Aggregate('Depot', { schema: Depot, right: SignedIn }) {}

export class Depots extends Records.Resource('Depots', {
	from: DepotRecord,
	right: SignedIn,
	title: 'name',
	search: ['name', 'address', 'labels'],
	list: ['name', 'address', 'labels']
}) {}
```

An address is stored as `{ street, line2, postalCode, city, country }`. Each line is a text, an empty one is `''`, and `country` has two letters such as `DE`.

- The browser fills all five lines at once from the address that it knows.
- The lines stand in the order that the country of the page's language uses. The page of a record and its cell in a list keep the same order.
- Street, city and country are needed. The postal code is optional, because some countries have none. A check of the record, as above, asks for more.
- `Schema.NullOr(Admin.Address())` is an address that a person can leave out. It is `null` as soon as every line is empty.
- A state or a province goes into the line of the city, such as `Portland, OR`.
- A search finds a street, a second line, a postal code and a city.

Entries are stored as a list such as `[{ key: 'color', value: 'red' }]`.

- A form refuses a key that stands there twice, a key without a value and a value without a key, each at its row. It leaves an empty row out.
- `most` is at most 200.
- A record from before the field existed has no entries.
- A search finds a key and a value.

Both kinds hold for people who work at the same time. When one person changes the street and another the city, both changes stay, and so do changes of two keys. When both change the same line or the same key, the second one reads who was first at this input. The history names each line and each key: `Address, City Hamburg → Bremen`.

Neither kind is a title or a sort. A part can hold an address, and it cannot hold entries.

The generated commands take only what changed: the lines of an address, and for entries what `Admin.entriesChange` finds between two lists. A command of your own takes the same input from `Admin.changesOf`, needs `RecordUnfit` in `rejects`, and its rule answers with the input:

```ts relabel.ts
import * as Admin from 'pilaster';

const before = [{ key: 'color', value: 'red' }];

export const changes = {
	address: { city: 'Bremen' },
	labels: Admin.entriesChange(before, [...before, { key: 'size', value: 'L' }])
};
```

## Several other records

A list of references links a record to many others, such as a product to its tags. The tags are records of a resource of their own.

```ts shop.ts
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import * as Admin from 'pilaster';
import { Records } from './records.ts';
import { SignedIn } from './session.ts';

const Tag = Schema.Struct({
	id: Schema.String,
	name: Schema.String.check(Schema.isNonEmpty())
});

export class TagRecord extends Records.Aggregate('Tag', { schema: Tag, right: SignedIn }) {}

export const Item = Schema.Struct({
	id: Schema.String,
	name: Schema.String.check(Schema.isNonEmpty()),
	tagIds: Schema.Array(Schema.String.pipe(Admin.refersTo(() => TagRecord.schema))).pipe(
		Schema.withDecodingDefaultKey(Effect.succeed([]))
	)
});

export class ItemRecord extends Records.Aggregate('Item', { schema: Item, right: SignedIn }) {}

export class Items extends Records.Resource('Items', {
	from: ItemRecord,
	right: SignedIn,
	title: 'name',
	search: ['name', 'tagIds'],
	list: ['name', 'tagIds']
}) {}

export class Tags extends Records.Resource('Tags', {
	from: TagRecord,
	right: SignedIn,
	title: 'name',
	search: ['name'],
	lists: [{ of: () => Items, through: 'tagIds' }]
}) {}
```

- The label comes from the name of the field: `tagIds` becomes "Tags".
- Lists, pages, forms and the history name the tags in the order of the alphabet. On a page, each name is a link with a [preview](#the-preview-of-a-related-record).
- The menu of a row narrows the list to one tag. The page of a tag lists its products through `lists`.
- Give the list a field of its own. Words that a field held before stay on its records, and nobody sees them.
- A list holds at most 50 records. `Schema.isMaxLength` sets a lower number. The list has to accept no record at all, so a minimum is refused. With `Records.ByHand` it may have one, and a person who may see fewer of the records gets a shorter list.
- The server checks each tag that is new in the list. An archived tag stays on the products that have it, and nobody can add it to another.
- A person sees the tags that they may see. The others stay on the record when this person saves, and the answers of the server leave them out.
- Of two people who change the same list, the second reads who was first. Their next save adds their changes to the list of the other.
- [`offers`](#offer-only-the-records-that-fit) narrows the tags of a form by a fixed condition. A list that follows another field is refused at the start.

A form sends the tags that a person added and removed. A command of your own takes the same input from `Admin.changesOf`, and its rule answers with it. The server checks each new tag here too, so the command needs `ReferenceRefused` and `RecordUnfit` in `rejects`:

```ts label.ts
import * as Domain from '@alchemy.run/domain';
import * as Schema from 'effect/Schema';
import * as Admin from 'pilaster';
import { RecordMissing, RecordUnfit, ReferenceRefused, snapshotOf } from 'pilaster/domain';
import { Records } from './records.ts';
import { SignedIn } from './session.ts';
import { Item } from './shop.ts';

const { tagIds } = Admin.changesOf({ tagIds: Item.fields.tagIds });

class ItemLabelled extends Domain.Event('ItemLabelled', snapshotOf(Item)) {}

class LabelItem extends Domain.Command('LabelItem', {
	middleware: [SignedIn],
	input: { id: Schema.String, tagIds },
	events: [ItemLabelled],
	rejects: [RecordMissing, ReferenceRefused, RecordUnfit]
}) {}

export class ItemRecord extends Records.Aggregate('Item', {
	schema: Item,
	right: SignedIn,
	commands: [LabelItem],
	decide: { LabelItem: (_, { tagIds }) => ({ tagIds }) }
}) {}
```

A cell of your own gets the names as one text. `Admin.namesIn(label)` turns it into a `Map` from each `id` to its name.

## Parts of a record

`Admin.Parts` keeps a list of entries inside the record, such as the sizes of a mug. Each entry has an `id` and fields of its own.

```ts mugs.ts
import * as Schema from 'effect/Schema';
import * as Admin from 'pilaster';
import { Records } from './records.ts';
import { SignedIn } from './session.ts';

const Size = Schema.Struct({
	id: Schema.String,
	name: Schema.String.check(Schema.isNonEmpty()),
	price: Schema.Number.check(Admin.isDecimal(2)).annotate({ title: 'Price in €' }),
	barcode: Schema.NullOr(Schema.String)
});

export const Mug = Schema.Struct({
	id: Schema.String,
	name: Schema.String.check(Schema.isNonEmpty()),
	sizes: Admin.Parts(Size, { title: 'name', most: 20 })
});

export class MugRecord extends Records.Aggregate('Mug', { schema: Mug, right: SignedIn }) {}

export class Mugs extends Records.Resource('Mugs', {
	from: MugRecord,
	right: SignedIn,
	title: 'name',
	list: ['name', 'sizes']
}) {}
```

- `title` is the field that names a part. The history says "Size Large added" and "Size Small, Price in € 11.00 → 12.00".
- `most` is 50 without a number of your own, and at most 200.
- `noun` gives the words for one part and for many, such as `{ one: 'size', other: 'sizes' }`. Without it, they come from the name of the field.
- The page of a record shows the parts as a table. A cell in a list says "3 sizes".
- Parts whose `title` is a file take [several files](files.md#several-files) at once.
- A part holds each kind of field that a record holds, except lists of references, parts, keys and values, and secrets. The server names a field of another kind when it starts.
- A record from before the list existed has no parts.
- The server checks each part like a record. A [check over several fields](resources.md#check-several-fields-together) of the part gets the values of one part. A check of the record can name a part with the path `['sizes', 1, 'price']`.
- `access` holds for the whole list. A person who may not read `sizes` finds no part on the page, in the list and in the history.
- Two people can change the same record at once. Changes to different parts, and to different fields of one part, both stay. When both change the same field, sort the list, or one removes what the other changed, the second one reads who was first and chooses.

The form shows one line for each part. A person opens a line and changes the fields of the part in place. They add, duplicate, sort and remove parts, and one save stores them together with the record:

- The line shows the title and the first two short fields that hold a value.
- A person sorts the parts by dragging a line by its handle, with the arrow keys on the handle, with two taps on two handles, or with "Move up" and "Move down".
- A removed part stays in the list with the button "Restore" until the save.
- A person reads what a save would do next to its button, such as "Sizes: 1 added, 2 changed".
- When the server refuses a part, its line opens and says what is wrong.
- The browser gives a new part a random `id`.
- A person who may only read `sizes` sees the table of the parts in the form, too.
- An action on many records asks for no parts, so its command needs them from `Admin.changesOf` or as `Schema.optionalKey`.

The generated commands take the parts, too. A new record takes the list, and an update takes what changed, which `Admin.partsChange` finds between two lists:

```ts prices.ts
import type * as Schema from 'effect/Schema';
import * as Admin from 'pilaster';
import type { Mug } from './mugs.ts';

type Mug = Schema.Schema.Type<typeof Mug>;

export const dearer = ({ id, sizes }: Mug, revision: number) => ({
	id,
	revision,
	changes: {
		sizes: Admin.partsChange(
			sizes,
			sizes.map((size) => ({ ...size, price: size.price + 1 }))
		)
	}
});
```

A command of your own takes the same input from `Admin.changesOf`, and its rule answers with it:

```ts resize.ts
import * as Domain from '@alchemy.run/domain';
import * as Schema from 'effect/Schema';
import * as Admin from 'pilaster';
import { RecordMissing, RecordUnfit, snapshotOf } from 'pilaster/domain';
import { Mug } from './mugs.ts';
import { Records } from './records.ts';
import { SignedIn } from './session.ts';

const { sizes } = Admin.changesOf({ sizes: Mug.fields.sizes });

class MugResized extends Domain.Event('MugResized', snapshotOf(Mug)) {}

class ResizeMug extends Domain.Command('ResizeMug', {
	middleware: [SignedIn],
	input: { id: Schema.String, sizes },
	events: [MugResized],
	rejects: [RecordMissing, RecordUnfit]
}) {}

export class MugRecord extends Records.Aggregate('Mug', {
	schema: Mug,
	right: SignedIn,
	commands: [ResizeMug],
	decide: { ResizeMug: (_, { sizes }) => ({ sizes }) }
}) {}
```

A part that refers to other records needs `ReferenceRefused` in `rejects` too.

A field that you add to the part later is empty on the parts from before when it accepts no value, such as `Schema.NullOr(Schema.String)`. Any other field needs a first value from `Schema.withDecodingDefaultKey`. The server says so in its log with `PartUnfit` when it reads the first list with such parts. The table of the list keeps its form, so `version` stays as it is.

[When a part is a record of its own](resources.md#when-a-part-is-a-record-of-its-own) helps to choose between parts and a relation.

## Text with markup

`Admin.Markup()` is for a text that another system wrote as HTML, such as a shop or an old website. Pages show it as formatted text. Lists and the history show its words.

```ts articles.ts
import * as Schema from 'effect/Schema';
import * as Admin from 'pilaster';

export const Article = Schema.Struct({
	id: Schema.String,
	name: Schema.String.check(Schema.isNonEmpty()),
	about: Admin.Markup()
		.check(Schema.isMaxLength(20_000))
		.annotate({ title: 'Text of the old shop' })
});
```

- The page draws headings, paragraphs, lists, quotes, code, lines, links, and bold, italic, underlined, struck, raised and lowered text. `h1` looks like `h2`, and `h5` and `h6` look like `h4`.
- A link keeps its address when it starts with `https:`, `http:` or `mailto:` and has at most 2,000 characters. A web address opens in a new tab. The text of any other link stays without its address.
- Styles, classes and all other attributes have no effect. A text that a style hides is therefore visible.
- The words of a table stay, each cell on a line of its own.
- The page leaves out pictures, scripts, styles, frames, drawings, formulas, sound, video, the inputs of a form, `<title>`, `<template>` and `<noscript>`, with the text inside them. It says "No text to show" when nothing is left.
- The page shows the first 5,000 tags of a text. A sentence at that place says so.
- The stored text stays as it is. The form shows all of it, and a person edits it as HTML. An edited text has `\n` at the end of each line.

An editor for HTML is not part of the admin. For a text that people write in the admin, use `{ kind: 'markdown' }`.

## Texts in several languages

`Languages.text` takes the schema of one text and stores it in each language. With two languages, both inputs stand side by side. With three or more, one switch changes the language of the whole form. A record page marks the texts that are missing.

Call `Admin.Languages` once and use it for every text, because one form has one set of languages.

## The preview of a related record

A small card opens beside the name of a related record when the pointer or the focus rests on it for half a second. The card has the title of the record and the first five fields of its page. Escape, a scroll and a press close it. A touch opens the record at once.

`detail` of the related resource decides the five fields, so put the ones that people look up most often first. The card obeys the same rights as the page: a field hidden from a person is absent, and a record that they may not open has no card.

A name has a card once its schema belongs to a resource of the panel. A cell of your own draws its value alone, and in a list, several names in one cell have no card.

## Offer only the records that fit

`offers` says which records a reference takes. A person who chose a building is then offered its open rooms, and another building empties a room that does not fit it:

```ts bookings.ts
import * as Schema from 'effect/Schema';
import * as Admin from 'pilaster';
import { Records } from './records.ts';
import { SignedIn } from './session.ts';

const Building = Schema.Struct({ id: Schema.String, name: Schema.String });

export class BuildingRecord extends Records.Aggregate('Building', {
	schema: Building,
	right: SignedIn
}) {}

const buildingId = Schema.String.pipe(Admin.refersTo(() => BuildingRecord.schema));

const Room = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	buildingId,
	state: Admin.Choice({ open: 'Open', closed: 'Closed' })
});

export class RoomRecord extends Records.Aggregate('Room', {
	schema: Room,
	right: SignedIn
}) {}

const Booking = Schema.Struct({
	id: Schema.String,
	title: Schema.String,
	buildingId,
	roomId: Schema.NullOr(Schema.String.pipe(Admin.refersTo(() => RoomRecord.schema)))
});

export class BookingRecord extends Records.Aggregate('Booking', {
	schema: Booking,
	right: SignedIn,
	offers: {
		roomId: {
			follows: ['buildingId'],
			where: ({ record }) => ({ state: 'open', buildingId: record.buildingId })
		}
	}
}) {}
```

- `where` answers with a filter on the other record, as a [lens](lenses.md) has it. `record` has the `id` and the fields of `follows`, and the `id` of a new record is `''`.
- Without `follows`, the condition is the same for each record. The key `'visits.roomId'` stands for the field of a [part](#parts-of-a-record), and `record` is the part then. A [link](resources.md#link-two-records) takes `offers` too.
- The condition narrows. A person is offered the records that they may see and that fit.
- A person fills in the followed field first, also when it may be empty. Until then, an empty room reads "Choose a building first". A room leaves the field with the building that a person takes away, and it comes back with it. A record that has a room and no building keeps the room until a person empties it.
- The form asks the server about the chosen room when the building changes, and the room leaves the field when it does not fit. The only room that fits is filled in. The room that the person chose comes back as soon as it fits again, also in place of the filled-in one. In a part, the room stays in the field, and the server checks it at the save.
- The server asks the same condition at each save. A form, an [import](import.md), an [agent](agents.md) and a run on many records are refused with `ReferenceRefused`, and the field says "Aula does not fit the building. Choose a room of this building." With [`because`](#offer-the-records-that-are-still-free), it says your own reason.
- A room that a booking has already stays, also after it closed. A new choice has to fit.
- A command that changes the building sends the room too, also when it stays the same. The forms, "Undo" and "Go back to this" do so. Without it, the command is refused at the room. A person who may see the room and not change it can send it like this too.
- A room that `decide` sets by itself, without an input for it, is taken as it is. So is a room that comes from the default value of its field.
- A filter, a calendar and the page of an import offer the closed rooms too, because old bookings name them.
- A person from whom `access` may hide a field that `where` reads is offered nothing. The start refuses `follows` on a field with the rule `hidden`, because the offered rooms would tell its value.

A command of your own that takes or changes one of these fields needs `ReferenceRefused` in `rejects`.

### Offer the records that are still free

`has` asks whether another record names the offered one. This form offers the lockers that no rental has yet:

```ts rentals.ts
import * as Schema from 'effect/Schema';
import * as Admin from 'pilaster';
import { Records } from './records.ts';
import { SignedIn } from './session.ts';

const Locker = Schema.Struct({ id: Schema.String, name: Schema.String });

export class LockerRecord extends Records.Aggregate('Locker', {
	schema: Locker,
	right: SignedIn
}) {}

const Rental = Schema.Struct({
	id: Schema.String,
	tenant: Schema.String,
	lockerId: Schema.String.pipe(Admin.refersTo(() => LockerRecord.schema))
});

export class RentalRecord extends Records.Aggregate('Rental', {
	schema: Rental,
	right: SignedIn,
	offers: {
		lockerId: {
			has: { taken: { through: 'lockerId' } },
			where: () => ({ taken: false }),
			because: 'A locker has one rental at a time.'
		}
	}
}) {}
```

`through` is the field that names the locker, here the one of a rental. `of: () => RepairRecord` asks another kind of record. An inner `where` narrows the records that count, and it has the same `record` as the outer one. The answers follow the rules of a [filter over other records](resources.md#ask-the-records-that-name-this-one).

- `because` is the rule in one sentence. When every locker is taken, the choice says "No matches. A locker has one rental at a time." A locker that somebody took in the meantime is refused with "Locker 7 does not fit. A locker has one rental at a time. Choose another one." Each offer takes `because`, also one without `has`.
- It helps the person who chooses. It is no lock: two people who save at the same moment can both get the locker.
- A rental never stands in its own way. When another rental has the locker too, it keeps the locker until a field changes that the offer follows.
- A person is offered a locker whose only rental is hidden from them, and the save takes it. A refusal would tell them about the rental.
- A person who may not list and open the rentals is offered nothing.
- "Restore" does not ask the condition, because a refusal would leave an archived rental that nobody can change or bring back.
- An [import](import.md#what-the-check-says) gives a locker to the first of its rows, and one "Add" of a [link](resources.md#link-two-records) gives a record to one pair alone.
- An offer can follow a field from [`derives`](#copy-a-field-of-a-chosen-record). The form reads the value as soon as the record is chosen, and offers the lockers that are free for it. A form that cannot read the value offers every locker, and the save refuses a taken one.
- A command of your own cannot take a field with `has` or a field that it follows, and its `decide` cannot change such a field. Leave both to the form.
- The server needs `resources.guards` beside the layer of the model. Without it, the start stops and says so.
- While servers of the release before `has` still run, a save with such a field is refused, and nothing is lost.

### Free between two times

A room has one lesson at a time. The offer follows both times of the lesson, and the inner `where` counts the lessons that overlap them:

```ts lessons.ts
import * as Schema from 'effect/Schema';
import * as Admin from 'pilaster';
import { Records } from './records.ts';
import { SignedIn } from './session.ts';

const Room = Schema.Struct({ id: Schema.String, name: Schema.String });

export class RoomRecord extends Records.Aggregate('Room', { schema: Room, right: SignedIn }) {}

const time = Schema.Number.annotate({ admin: { kind: 'dateTime' } });

const Lesson = Schema.Struct({
	id: Schema.String,
	subject: Schema.String,
	start: time,
	end: time,
	roomId: Schema.String.pipe(Admin.refersTo(() => RoomRecord.schema))
});

export class LessonRecord extends Records.Aggregate('Lesson', {
	schema: Lesson,
	right: SignedIn,
	offers: {
		roomId: {
			follows: ['start', 'end'],
			has: {
				taken: {
					through: 'roomId',
					where: ({ record }) => ({ start: { lt: record.end }, end: { gt: record.start } })
				}
			},
			where: () => ({ taken: false }),
			because: 'A room has one lesson at a time.'
		}
	}
}) {}
```

- A lesson can begin in the minute in which another one ends. An archived lesson takes no room.
- For one of several values write `in`. With a field `state`, `state: { in: ['booked', 'running'] }` beside the two times lets a canceled lesson free its room.
- The server asks again at each save, also after a move in a [calendar](calendars.md#move-a-record). The refusal says "Aula does not fit. A room has one lesson at a time. Choose another one."
- Two people who save at the same moment can both get the room. Where that must never happen, one record has to hold the [rule over the others](actions.md#a-rule-over-other-records).

## A secret

`Admin.Secret` is a field for a password, a token or a PIN that your team has to read again. The server encrypts the text before it stores it. A list, a page, a file and a search have only "Set" or "Empty".

```ts mailboxes.ts
import * as RpcMiddleware from 'effect/rpc/RpcMiddleware';
import * as Schema from 'effect/Schema';
import * as Admin from 'pilaster';
import { Records } from './records.ts';
import { SignedIn } from './session.ts';

export class MayReveal extends RpcMiddleware.Service<MayReveal>()('MayReveal') {}

const Mailbox = Schema.Struct({
	id: Schema.String,
	name: Schema.String.check(Schema.isNonEmpty()),
	password: Schema.NullOr(Admin.Secret(Schema.String.check(Schema.isMinLength(8))))
});

export class MailboxRecord extends Records.Aggregate('Mailbox', {
	schema: Mailbox,
	right: SignedIn,
	reveals: MayReveal
}) {}

export class Mailboxes extends Records.Resource('Mailboxes', {
	from: MailboxRecord,
	right: SignedIn,
	title: 'name'
}) {}
```

The server needs the [layer with the keys](storage.md#the-keys-of-secrets) beside the store.

- The form has an empty password input with "Set" or "Empty" at its label. An empty input keeps the value, and with `Schema.NullOr` the button "Remove" empties it. A save that replaces or removes a secret has no ["Undo"](actions.md#take-back-a-change): the server gives the former value to nobody.
- The page has a mark in place of each secret, such as `sealed.` with 16 characters. A form, a script and an import refuse a text of this shape as a new secret, so a record that is sent back as it was read loses no password.
- An empty text or nothing but spaces is refused. Send `null` to remove a value.
- [`when`](resources.md#fill-in-a-field-only-while-it-is-in-use) can ask for a secret or empty it, as for each other field. The emptied value stays encrypted in the events until somebody chooses ["Delete for good"](storage.md#delete-a-record-for-good). The other secrets of the record still open. The start refuses a secret as the field that decides, and an `else` for a secret, because a fixed value would stand in the code.
- `reveals` names the right to read a value. It brings the query `MailboxSecret({ id, field })`, which answers a `Redacted` text or `null`, and each answer leaves an entry in the history of the record. Without `reveals` nobody reads a value through the admin.
- A person with this right has "Show" and "Copy" beside "Set" on the page of the record. "Show" puts the value in its row for 30 seconds. "Hide", another page, a new value and the end of the session close it earlier. "Copy" puts the value in the clipboard without showing it.
- The history says "Password: Opened" for each "Show" and each "Copy". "Copy" beside an open value adds no entry. "Updated" stays at the last change.
- A value leaves the browser when its row closes. The address, the stored state of the page and the way back never have it. A copied value stays in the clipboard until the person copies something else.
- The start refuses a secret as a title, in `search`, `filters`, `sorts` and `offersUsed`, inside a [part](#parts-of-a-record) and with a default other than `null`.
- A condition of a [lens](lenses.md) or a [filter of your own](resources.md#a-filter-with-a-condition-of-your-own) on a secret, such as `{ password: { not: null } }`, tells only whether one is set. It is closed to a person from whom the field is hidden.
- A script writes a value as `Domain.Sealed(Schema.String).plain('Mailbox/7', text)` in the input of `UpdateMailbox`. Give each new password a new `commandId`. Domain compares a repeated command without its secrets, so it answers "accepted" and keeps the first password. A row for `MailboxRecord.bring` has the text itself.

### What a secret protects

Somebody who has the database of the records and none of its keys reads no password. These people and places still do:

- The server can read each secret. So can a person who has the root key and both databases.
- A value that somebody has read is on their screen or in their clipboard. The admin cannot take it back.
- An entry says that the server gave the value to this person. A connection that breaks at that moment leaves the entry too.
- Code of yours that opens a value through `Domain.Vault` leaves no entry.
- An earlier password stays encrypted in the events until the record is [deleted for good](storage.md#delete-a-record-for-good). The admin gives out only the one of today.

### Make a secret of a text field

Declare a new field, such as `password` beside the former `code`. Send each text to it with `UpdateMailbox` from a script, and take `code` out of the schema in a later release. The former texts stay readable in the events until the record is deleted for good, and in the former table until you drop it. So change these passwords afterwards.

Do not put `Admin.Secret` on the field that has the texts. The page of each record with a text in its events then answers "Internal server error", and no change of it is saved. The log says `Expected object | null at ["record"]["code"]`. Put the former schema back, and these records open again. A record that got a password in between opens only with `Admin.Secret`.

## Copy a field of a chosen record

`derives` copies a value from the record that a reference names. A repair then has the drive of its machine, and it asks for the battery when this drive is electric:

```ts battery-repairs.ts
import * as Schema from 'effect/Schema';
import * as Admin from 'pilaster';
import { Records } from './records.ts';
import { SignedIn } from './session.ts';

const Drive = Admin.Choice({ electric: 'Electric', fuel: 'Fuel' });

const Machine = Schema.Struct({ id: Schema.String, name: Schema.String, drive: Drive });

export class MachineRecord extends Records.Aggregate('Machine', {
	schema: Machine,
	right: SignedIn
}) {}

const Repair = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	machineId: Schema.String.pipe(Admin.refersTo(() => MachineRecord.schema)),
	drive: Schema.NullOr(Drive),
	battery: Schema.NullOr(Admin.Choice({ full: 'Full', half: 'Half full', flat: 'Flat' }))
});

export class RepairRecord extends Records.Aggregate('Repair', {
	schema: Repair,
	right: SignedIn,
	derives: { drive: 'machineId.drive' },
	when: { battery: { while: { drive: ['electric'] }, needed: true } }
}) {}
```

- The path names a reference to one record, and a field of the record chosen there. Both fields are of the same kind, with the same unit or currency. References, files and lists of parts stay out, and the start refuses a [secret](#a-secret) on either side.
- The server copies the value when a record is made and when its reference changes. A machine that gets another drive later changes no repair.
- The copy is no input. `CreateRepair` and `UpdateRepair` lack it, so a form, an [import](import.md), an [agent](agents.md) and a script cannot send it. The page shows it, and the list filters and sorts by it.
- An empty reference has an empty copy. The start asks for `Schema.NullOr(...)` when the reference can be empty.
- The form shows the drive of the chosen machine as a locked field with "Follows from Machine.", and an electric machine brings the battery into the form. The copy itself is made at the save, with the drive that the machine has then.
- A list that [follows](#offer-only-the-records-that-fit) the drive offers what fits the chosen machine. It waits until a machine is chosen and the form knows its drive.
- A form that cannot read the drive shows the battery and offers the whole list. The server decides at the save.
- The new repair is refused at the machine when the schema of the repair does not take the value: "Longest does not take the value of this Machine. Choose another one."
- A change of the machine, such as a move in the [calendar](calendars.md), has no "Undo", because the former machine can have another drive by now. ["Go back to this"](resources.md#go-back-to-an-earlier-state) brings the former machine back with its drive of today, and says so.
- A command of your own that changes the machine takes `machineId` as an input, and its `decide` leaves the drive as it is. It needs `RecordUnfit` in `rejects`. The server stops any other one with an error for you. A command that empties the reference needs no input for it.
- A [link](resources.md#link-two-records) takes `derives` too, over each of its two ends.

[Rights](rights.md#which-fields-a-person-sees) says who reads a copy.

### Records from before the copy

Give the new field `null` as its first value, and [raise `version`](storage.md#change-a-schema) of the resource:

```ts first-drive.ts
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import * as Admin from 'pilaster';

const Drive = Admin.Choice({ electric: 'Electric', fuel: 'Fuel' });

export const drive = Schema.NullOr(Drive).pipe(Schema.withDecodingDefaultKey(Effect.succeed(null)));
```

A script then sends each repair its own machine once: `UpdateRepair` with `changes: { machineId }`. The server reads the drive, because the copy is `null`. When this drive needs a battery, the same command brings the battery, or the repair is refused there.

This also holds later. A machine without a drive leaves the copy empty, and the next change that names the machine reads it again. A machine that the form sends along with another field, because [`offers`](#offer-only-the-records-that-fit) follows this field, reads nothing.

## Create a missing record

The list of a reference ends with a row such as "New factory" when the person may create one. After a search for "Harbour" the row reads "New factory “Harbour”". It opens the form of the factory over the form that the person is filling in, with "Harbour" as its title. The new factory is saved at once and chosen in the field, and the first form keeps what was typed. When the person cancels the first form, the factory stays.

- The row stands in the form of a record, in its [parts](#parts-of-a-record), in the calendar and in the form of an [action](actions.md). A cell of a list, a filter and the import have none.
- A person without the right to create reads "You can choose a factory, but not create one." after a search without a result.
- An [action](actions.md) of your own in place of the form needs `saves`, or the row is absent.
- Up to three forms lie on each other. The third has no such row.
- A new record can be out of reach for the field, because its creator may not see it or because it does not [fit](#offer-only-the-records-that-fit). The field stays empty then and says that the record exists.
- The new record starts with the values that `offers` asks for as an equal value. With North as the building of the booking, the form of the new room has North and "Open", and the person can change both.

`create: false` takes the row away from one field:

```ts machines.ts
import * as Schema from 'effect/Schema';
import * as Admin from 'pilaster';
import { Records } from './records.ts';
import { SignedIn } from './session.ts';

const Factory = Schema.Struct({
	id: Schema.String,
	name: Schema.String.check(Schema.isNonEmpty())
});
export class FactoryRecord extends Records.Aggregate('Factory', {
	schema: Factory,
	right: SignedIn,
	unique: ['name']
}) {}

export const Machine = Schema.Struct({
	id: Schema.String,
	name: Schema.String.check(Schema.isNonEmpty()),
	factoryId: Schema.String.pipe(Admin.refersTo(() => FactoryRecord.schema)),
	formerFactoryId: Schema.NullOr(
		Schema.String.pipe(Admin.refersTo(() => FactoryRecord.schema, { create: false }))
	)
});
```

Two people can miss the same factory at the same moment. With [`unique: ['name']`](#one-value-one-record) the server saves the first "Harbour". The form of the second person says "Harbour exists already." and has a button "Use Harbour", which chooses the factory that is there. When this factory is archived, they read "An archived factory has this name." When it is hidden from them, they read "This name is taken."

## One value, one record

`unique` names the fields whose value one record alone may have:

```ts members.ts
import * as Schema from 'effect/Schema';
import * as Admin from 'pilaster';
import { Records } from './records.ts';
import { SignedIn } from './session.ts';

const Team = Schema.Struct({
	id: Schema.String,
	name: Schema.String.check(Schema.isNonEmpty())
});
export class TeamRecord extends Records.Aggregate('Team', { schema: Team, right: SignedIn }) {}

const Member = Schema.Struct({
	id: Schema.String,
	name: Schema.String.check(Schema.isNonEmpty()),
	email: Schema.String,
	number: Schema.NullOr(Schema.Int),
	teamId: Schema.NullOr(Schema.String.pipe(Admin.refersTo(() => TeamRecord.schema)))
});

export class MemberRecord extends Records.Aggregate('Member', {
	schema: Member,
	right: SignedIn,
	unique: ['email', ['number', 'teamId']]
}) {}
```

No two members have the same email. The inner list keeps its fields [unique together](#several-fields-together): the number 7 can stand once in each team.

- The server checks a value when it changes, in the form, in an import, in a [run over many records](actions.md#run-it-on-many-records) and from a script. Of two people who save the same email at the same moment, the second one reads "This email is taken." at the field.
- A text counts without the spaces around it and in lower case, so `Ada@club.test ` is taken by `ada@club.test`. The record keeps what the person typed. "Müller" and "Muller" are two values.
- An empty field takes nothing. Any number of members can have no number.
- A value from a default counts like a typed one. `Effect.sync` can make one for each record, such as a code. A fixed default fits one record alone.
- An archived member keeps its value, so a restore always passes. A person who may see the member reads "An archived member has this email." Deleting it [for good](storage.md#delete-a-record-for-good) frees the value at once.
- A text, a number, a choice and a reference can be unique. The server stops at the start, and says why, for a date, a time, a length, a list, parts, a file, a [secret](#a-secret), the `id`, a [copy](#copy-a-field-of-a-chosen-record), and a field with `else` in [`when`](resources.md#fill-in-a-field-only-while-it-is-in-use).

A [command of your own](actions.md) that changes the field takes it as an input and names `RecordTaken` from `pilaster/domain` in its `rejects`. The server says so at the start. A command that works the value out by itself saves nothing, and the log of the server names the command and the field.

A [`Domain.Decision` of your own](actions.md#a-rule-over-other-records) that records `MemberRecord.Created` or `MemberRecord.Updated` passes `unique` by, and the server starts with it. Two members can then have the same email. Let `CreateMember`, `UpdateMember` or a command in `commands` of the aggregate write such a field.

### Several fields together

| `unique`                 | What the server refuses                                                    |
| ------------------------ | -------------------------------------------------------------------------- |
| `['number', 'teamId']`   | a number that any other member has, and a team that any other member is in |
| `[['number', 'teamId']]` | a number that another member of the same team has                          |

- The first field of the inner list shows the message: "This number is taken in this team." Without a reference behind it, the message names both: "This first name and last name are taken."
- Each field counts as it does alone, and a member without a number or without a team takes nothing.
- A change of one field is held to both. A person who moves a member to another team sends the team alone, and so does an import with that column. The server reads the number that the member has.
- When somebody else changes the number in the same moment, the form shows their number and who changed it. The next save keeps that number and moves the member.
- A person who may not set the number can still move the member, as long as the number is free in the new team.
- A field that [`access`](rights.md#which-fields-a-person-sees) can hide stops the start, because the message would tell its value.
- A command of your own that changes one of the fields takes each of them as an input.

### Switch it on later

Add `unique` to an aggregate that has records already, and leave its `version` as it is. At the start the server makes one index for each entry of `unique`, which took 131 ms for 100,000 records.

1. Deploy the release, and wait until 30 seconds after the last server of the release before has stopped. Until then two people can still save the same value, and a person can read "Internal server error" after a save. The record may be saved all the same, so they look for it in the list first.
2. [Export the list](resources.md#export-a-list), and look for doubles. Two records that share a value from before stay, and a person can change their other fields. Nobody else gets the value while one of them has it.

### While the list fills

A server lets a person save a new value once it has compared the list with the saved events. It does so at each start, which took 2 seconds for 100,000 records. After a higher [`version`](storage.md#change-a-schema) it also writes every row again, which took 18 to 29 seconds for as many.

A person who saves a new value meanwhile waits for up to 5 seconds. Then they read "The list of members is still being filled. Try again in a few minutes." at the field. The form keeps what they typed, and every other change is saved.

An import or an action on many records that saves a new value waits until the list is full, then it goes on.

In Postgres the events have to stand in the same database as the tables, as in [the shop](storage.md#in-postgres). Without them nobody can save a new value. The log says so 5 minutes after the first try.

## A field type of your own

`kind` can have a name of your own. A field type draws the value in a list and on a page, and its input in a form.

```ts stars.ts
import * as Schema from 'effect/Schema';
import { controlOf, fieldTypes, TextSkeleton, type FieldType } from 'pilaster/fields';
import { ClippedText, Field } from 'pilaster/shadcn';

export const Rating = Schema.Int.annotate({ admin: { kind: 'stars' } });

const wordsFor = (value: number) => `${value} of 5 stars`;

const stars: FieldType<number> = {
	size: 'short',
	skeleton: TextSkeleton,
	cell: (h, { value }) => ClippedText(h, wordsFor(value)),
	display: (h, { value }) => h.span.children(wordsFor(value)),
	text: ({ value }) => wordsFor(value),
	input: (h, entered) => {
		const { options, describedBy } = controlOf(entered);
		return Field(
			h,
			options,
			h.input
				.attrs({
					id: entered.id,
					type: 'range',
					min: '0',
					max: '5',
					'aria-describedby': describedBy
				})
				.disabled(entered.readOnly || entered.busy)
				.value(entered.draft)
				.on('input', ({ value }) => entered.onChange(value))
		);
	},
	draft: String,
	parse: (draft) => (draft === '' ? undefined : Number(draft)),
	read: (cell) => {
		const [, count] = /^([0-5]) of 5 stars$/.exec(cell) ?? [];
		return count === undefined ? undefined : Number(count);
	}
};

export const ownTypes = { ...fieldTypes, stars };
```

Give `ownTypes` to `pagesOf` in place of `fieldTypes`.

`read` is optional. It turns the text of a cell in a CSV file back into the value, so it takes what `text` writes. `undefined` refuses the cell. Without `read`, an [import of a file](import.md) leaves the field out.

`align: 'end'` is optional too. It puts the value and the head of its column at the right edge in a list, as `number` and `money` do.

### A number with a unit

A rental takes 3 days or 3 hours. The field stores hours, its input takes both units, and its help follows what a person types:

```ts lengths.ts
import * as Schema from 'effect/Schema';
import { controlOf, fieldTypes, TextSkeleton, type FieldType } from 'pilaster/fields';
import { ClippedText, Field, Input } from 'pilaster/shadcn';

export const Length = Schema.Int.check(
	Schema.isBetween({ minimum: 1, maximum: 720 }, { message: 'Enter 1 hour to 30 days.' })
).annotate({ admin: { kind: 'length' } });

const wordsFor = (hours: number) => {
	const [count, unit] = hours % 24 === 0 ? [hours / 24, 'day'] : [hours, 'hour'];
	return `${count} ${unit}${count === 1 ? '' : 's'}`;
};

const hoursIn = (text: string) => {
	const [, count, unit] = /^(\d+) ?(day|hour)s?$/i.exec(text.trim()) ?? [];
	return unit ? Number(count) * (unit.toLowerCase() === 'day' ? 24 : 1) : undefined;
};

const helpFor = (draft: string) =>
	/day/i.test(draft) && hoursIn(draft)
		? `That makes ${hoursIn(draft)} hours.`
		: 'Enter days or hours, such as 3 days.';

const length: FieldType<number> = {
	size: 'short',
	invalid: 'Enter a length such as 3 days or 3 hours.',
	skeleton: TextSkeleton,
	cell: (h, { value }) => ClippedText(h, wordsFor(value)),
	display: (h, { value }) => h.span.children(wordsFor(value)),
	text: ({ value }) => wordsFor(value),
	input: (h, entered) => {
		const { id, draft, readOnly, busy, onChange } = entered;
		const help = entered.help ?? (readOnly ? undefined : helpFor(draft));
		const { options, invalid, describedBy } = controlOf({ ...entered, help });
		return Field(
			h,
			options,
			Input(h, {
				props: { value: draft },
				onUpdate: ({ value }) => onChange(value)
			}).attrs({
				id,
				autocomplete: 'off',
				readonly: readOnly || busy ? '' : undefined,
				'aria-invalid': invalid ? 'true' : undefined,
				'aria-describedby': describedBy
			})
		);
	},
	draft: wordsFor,
	parse: hoursIn,
	read: hoursIn
};

export const ownTypes = { ...fieldTypes, length };
```

- A field type keeps one value. `Records.Aggregate` refuses `Schema.Struct({ count, unit })`, so the number and its unit become one number of hours. A list then sorts 3 hours before 10 days.
- `draft` is the text in the input, and `parse` makes the value of it. A person who types `24 hours` keeps this text until they save, and reads `1 day` afterwards.
- `entered.help` holds a sentence of the form, such as "Follows from Machine.", and goes first.

## A cell of a CSV file

`Admin.cell(value)` writes one cell of a CSV file. It doubles the quotes, and puts a `'` in front of a text that a spreadsheet would run as a formula. The import takes this `'` away again.

Divide the cells by the sign that the spreadsheet of the reader expects: `;` where people write 1.5 as `1,5`, and `,` elsewhere. A spreadsheet that divides at another sign can split the text `x;=1+1` and run its second half.
