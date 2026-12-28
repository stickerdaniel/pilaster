# Fields

The schema of a field decides how a person sees it and how they enter it.

## From the schema

| Schema                                               | In the form                                 |
| ---------------------------------------------------- | ------------------------------------------- |
| `Schema.String`                                      | one line of text                            |
| `Schema.String.check(Schema.isMaxLength(80))`        | one line, with the characters that are left |
| `Schema.Int`, `Schema.Number`                        | a number                                    |
| `Schema.Number.check(Admin.isDecimal(2))`            | a number with at most two decimals          |
| `Schema.Boolean`                                     | a checkbox                                  |
| `Schema.NullOr(Schema.Boolean)`                      | a choice of yes, no and nothing             |
| `Schema.Literals(['open', 'closed'])`                | a choice, with words made from the values   |
| `Admin.Choice({ open: 'Open for all' })`             | a choice, with your own words               |
| `Admin.Choices({ store: 'Store', web: 'Web shop' })` | several choices                             |
| `Admin.Tags({ most: 5 })`                            | tags, with the words that are in use        |
| `Admin.Markup()`                                     | HTML in a field with several lines          |
| `Schema.String.pipe(Admin.refersTo(() => Room))`     | a search for another record                 |
| `Schema.NullOr(...)`                                 | the same input, marked as optional          |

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

Four annotations change the look of a value alone:

- `{ as: 'id' }` adds a button to copy it.
- `{ as: 'badge', variants }` colours a choice. A variant is `secondary`, `success`, `warning` or `destructive`.
- `{ as: 'ago' }` shows how long ago a time was.
- `{ as: 'person' }` shows a related person with their initials.

More annotations help a person to fill in the form:

- `title` is the label. Without it, the label is made from the name of the field. In a relation, it stands before `refersTo`: `Schema.String.annotate({ title: 'Room' }).pipe(Admin.refersTo(() => Room))`.
- `admin.help` is a sentence below the input.
- `admin.whenEmpty` is the text in place of an empty value.
- `admin.follows` names the fields that decide which records a person can choose.

```ts rooms.ts
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import * as Admin from 'pilaster';

const Languages = Admin.Languages({ en: 'English', de: 'German' });

export const Room = Schema.Struct({
	id: Schema.String.annotate({ title: 'ID', admin: { as: 'id' } }),
	name: Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(60)),
	status: Schema.Literals(['open', 'closed']).annotate({
		admin: { as: 'badge', variants: { open: 'success' } }
	}),
	opensAt: Schema.NullOr(Schema.String).annotate({
		title: 'Opening time',
		admin: { kind: 'time', whenEmpty: 'Open all day', help: 'Leave it empty for all day.' }
	}),
	longestBooking: Schema.Int.annotate({ admin: { kind: 'duration', unit: 'minutes' } }).pipe(
		Schema.withDecodingDefaultKey(Effect.succeed(120))
	),
	title: Languages.text(Schema.String.check(Schema.isMaxLength(60))),
	description: Languages.text(Schema.String.annotate({ admin: { kind: 'markdown' } }))
});
```

`Schema.withDecodingDefaultKey` gives a new record its first value, here 120 minutes. A record from before the field existed gets the same value.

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
- A list can be a column and part of the search. It has no filter and no sorting.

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

A name has a card once its schema belongs to a resource of the panel. A cell of your own draws its value alone.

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
	parse: (draft) => (draft === '' ? undefined : Number(draft))
};

export const ownTypes = { ...fieldTypes, stars };
```

Give `ownTypes` to `pagesOf` in place of `fieldTypes`.
