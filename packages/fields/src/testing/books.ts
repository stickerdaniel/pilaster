import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import { UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { RevealClippedText } from '#repo/components/internal';
import { Choices as Several, fieldOf, folded, isDecimal, Markup, Tags } from '#repo/core/internal';
import { bindField } from '../bind.ts';
import { ChoicesUnread, fitted, followersOf, ReadChoices, type Choices } from '../choices.ts';
import { fieldTypes } from '../registry.ts';

const Named = Schema.Struct({ id: Schema.String, name: Schema.String });
const Time = Schema.NullOr(Schema.Int.annotate({ admin: { kind: 'dateTime' } }));

const Book = {
	title: Schema.String.check(Schema.isMaxLength(40)),
	summary: Schema.String.check(Schema.isBetweenLength(0, 200)).annotate({
		admin: { kind: 'longText' }
	}),
	review: Schema.String.check(Schema.isMaxLength(300)).annotate({ admin: { kind: 'markdown' } }),
	blurb: Markup(),
	pages: Schema.NullOr(Schema.Int),
	price: Schema.NullOr(Schema.Number.check(isDecimal(2))),
	reading: Schema.NullOr(Schema.Int).annotate({ admin: { kind: 'duration', unit: 'minutes' } }),
	lending: Schema.NullOr(Schema.Int).annotate({
		admin: { kind: 'duration', unit: 'days', whenEmpty: 'As long as you like' }
	}),
	calledAt: Schema.NullOr(Schema.String).annotate({ admin: { kind: 'time' } }),
	reserved: Schema.Boolean,
	cover: Schema.Literals(['hardcover', 'paperback']),
	state: Schema.NullOr(Schema.Literals(['available', 'lent', 'lost'])).annotate({
		admin: { as: 'badge', variants: { available: 'success', lent: 'warning', lost: 'destructive' } }
	}),
	soldIn: Several({
		store: 'Store',
		web: 'Web shop',
		fair: 'Fair',
		club: 'Book club',
		phone: 'Phone',
		market: 'Market'
	}),
	genres: Several({
		crime: 'Crime',
		fantasy: 'Fantasy',
		history: 'History',
		poetry: 'Poetry',
		science: 'Science',
		travel: 'Travel',
		street: 'Große Straßen'
	}),
	tags: Tags({ most: 4 }),
	dueAt: Time,
	shelfId: Schema.String.annotate({ admin: { relation: () => Named } }),
	authorId: Schema.String.annotate({ admin: { relation: () => Named, as: 'person' } }),
	awardIds: Schema.Array(Schema.String.annotate({ admin: { relation: () => Named } })).check(
		Schema.isMaxLength(2)
	),
	editorIds: Schema.Array(Schema.String.annotate({ admin: { relation: () => Named } })),
	seriesId: Schema.NullOr(Schema.String).annotate({
		admin: { relation: () => Named, follows: ['authorId'] }
	}),
	changedAt: Time.annotate({ admin: { as: 'ago' } }),
	id: Schema.String.annotate({ admin: { as: 'id' } })
};

type Bound = ReturnType<typeof bindField<unknown>>;

export const fields: Record<string, Bound> = {};
for (const [id, schema] of Object.entries(Book))
	fields[id] = bindField(fieldTypes, fieldOf(id, schema), 'Books', fields);

const FIRST = ['Ada', 'Bela', 'Cleo', 'Dora', 'Emil', 'Finn', 'Gita', 'Hugo'];
const LAST = ['Ashdown', 'Birch', 'Calder', 'Dunmore', 'Ellery', 'Fairfax'];
export const AUTHORS = LAST.flatMap((last, group) =>
	FIRST.map((first, index) => ({
		id: String(group * FIRST.length + index + 1),
		label: `${first} ${last}`
	}))
);
const SHELVES = ['North wall', 'Reading room', 'Archive'].map((label, index) => ({
	id: String(index + 1),
	label
}));
const AWARDS = ['Silver pen', 'Golden pen', 'First page'].map((label, index) => ({
	id: String(index + 1),
	label
}));
const WORDS = ['Harbour', 'Night watch', 'Slow', 'Ärger'].map((word) => ({
	id: word,
	label: word
}));
const SHOWN_FIRST = 20;

const SERIES: Readonly<Record<string, readonly string[]>> = {
	1: ['Harbour nights', 'Field notes', 'Letters home'],
	2: ['Field notes'],
	3: ['Tide tables', 'Long roads']
};

const choicesIn = (
	field: string,
	follows: { readonly [id in string]?: unknown },
	search = ''
): Choices => {
	const series = SERIES[String(follows['authorId'])] ?? [];
	const all =
		{
			shelfId: SHELVES,
			authorId: AUTHORS,
			awardIds: AWARDS,
			editorIds: AUTHORS,
			tags: WORDS,
			seriesId: series.map((label) => ({ id: label, label }))
		}[field] ?? [];
	const found = all.filter(({ label }) => folded(label).includes(folded(search)));
	return { entries: found.slice(0, SHOWN_FIRST), complete: found.length <= SHOWN_FIRST };
};

export const bookChoices = (
	options: {
		readonly asked?: string[];
		readonly fails?: () => boolean;
		readonly slow?: boolean;
		readonly refused?: boolean;
		readonly entries?: Choices['entries'];
	} = {}
) =>
	ReadChoices.toLayer(({ field, follows, search }) =>
		Effect.gen(function* () {
			options.asked?.push(`${field} ${search}`.trim());
			if (options.slow) yield* Effect.sleep('1 second');
			const { refused = false, fails = () => refused } = options;
			if (fails()) return yield* new ChoicesUnread({ refused });
			if (options.entries) return { entries: options.entries, complete: true };
			return choicesIn(field, follows ?? {}, search);
		})
	);

const Drafts = Schema.Record(Schema.String, Schema.String);
const Labels = Schema.Record(Schema.String, Schema.String);
const Look = Schema.Literals(['open', 'readOnly', 'busy', 'help', 'error', 'bare']);

const FormMessage = UiSchema.TaggedEnum({
	Typed: { id: Schema.String, draft: Schema.String, label: Schema.String }
});

export const BookForm = Html.component({
	name: 'BookForm',
	props: Schema.Struct({
		ids: Schema.Array(Schema.String),
		drafts: Drafts,
		labels: Labels,
		look: Look
	}),
	model: Schema.Struct({ drafts: Drafts, labels: Labels }),
	message: FormMessage,
	restore: false
}).make({
	init: ({ props }) => ({ drafts: props.drafts, labels: props.labels }),
	update: {
		Typed: ($, { id, draft, label }) => ({
			labels: { ...$.model.labels, [id]: label },
			drafts: fitted(
				fields,
				{
					drafts: { ...$.model.drafts, [id]: draft },
					labels: {},
					waiting: followersOf(fields, id),
					fallen: {}
				},
				choicesIn
			).drafts
		})
	},
	view: (h, { drafts, labels }) => {
		const { ids, look } = h.props;
		return h.form.class('flex flex-col gap-6').children(
			ids.map((id) =>
				h.div.key(id).children(
					fields[id]?.input(h, {
						id: h.id(id),
						drafts,
						label: labels[id],
						readOnly: look === 'readOnly',
						busy: look === 'busy',
						bare: look === 'bare',
						help: look === 'help' ? `About the ${fields[id].title.toLowerCase()}.` : undefined,
						error: look === 'error' ? `Check the ${fields[id].title.toLowerCase()}.` : undefined,
						onChange: (draft, label = '') => FormMessage.Typed({ id, draft, label })
					})
				)
			)
		);
	}
});

const Value = Schema.Union([
	Schema.String,
	Schema.Number,
	Schema.Boolean,
	Schema.Null,
	Schema.Array(Schema.String)
]);

const FilterMessage = UiSchema.TaggedEnum({ Filtered: { values: Schema.Array(Value) } });

export const BookFilter = Html.component({
	name: 'BookFilter',
	props: Schema.Struct({ id: Schema.String, values: Schema.Array(Value) }),
	model: Schema.Struct({ values: Schema.Array(Value) }),
	message: FilterMessage
}).make({
	init: ({ props: { values } }) => ({ values }),
	update: { Filtered: (_, { values }) => ({ values }) },
	view: (h, { values }) =>
		h.div.children(
			fields[h.props.id]?.filter(h, {
				values,
				onPick: (picked) => FilterMessage.Filtered({ values: picked as typeof values })
			}),
			h.output.children(JSON.stringify(values))
		)
});

export const BookTable = Html.component({
	name: 'BookTable',
	props: Schema.Struct({
		books: Schema.Array(Schema.Record(Schema.String, Value)),
		labels: Labels,
		now: Schema.Number
	}),
	model: Schema.Null,
	message: Schema.Never
}).make({
	init: () => null,
	update: {},
	view: (h) => {
		const { books, labels, now } = h.props;
		const given = (id: string, value: unknown, record: string) => ({
			value,
			label: labels[id],
			now,
			record
		});
		return h.div.children(
			h.table.class('w-full table-fixed text-sm').children(
				h.tbody(
					Object.values(fields).map((field) =>
						h.tr
							.key(field.id)
							.class('border-b')
							.children(
								h.th
									.class('w-28 p-2 text-left font-normal text-muted-foreground')
									.children(field.title),
								h.td
									.class('w-40 p-2')
									.attr('aria-hidden', 'true')
									.children(field.skeleton(h, '50%')),
								books.flatMap((book, index) => [
									h.td
										.key(`cell-${index}`)
										.class('p-2')
										.attr('data-part', `${field.id}-cell-${index}`)
										.children(field.cell(h, given(field.id, book[field.id], `cell-${index}`))),
									h.td
										.key(`display-${index}`)
										.class('p-2')
										.attr('data-part', `${field.id}-display-${index}`)
										.children(field.display(h, given(field.id, book[field.id], `display-${index}`)))
								])
							)
					)
				)
			),
			RevealClippedText(h, {})
		);
	}
});
