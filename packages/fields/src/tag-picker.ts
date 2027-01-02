import * as Equal from 'effect/Equal';
import * as Option from 'effect/Option';
import * as AsyncResult from 'effect/reactivity/AsyncResult';
import * as Schema from 'effect/Schema';
import { UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { Field, MultiCombobox } from '#repo/components/internal';
import { folded } from '#repo/core/internal';
import { Follows, isRefused, ReadAgain, ReadChoices, type Choices } from './choices.ts';
import { draftOf, listIn, type List } from './list.ts';
import { controlOf, LockedInput } from './parts.ts';
import type { Entered } from './type.ts';

const TagMessage = UiSchema.TaggedEnum({
	Opened: {},
	Typed: { text: Schema.String },
	Picked: { tags: Schema.Array(Schema.String), text: Schema.String },
	Left: {}
});

const TagEvents = UiSchema.TaggedEnum({ Picked: { tags: Schema.Array(Schema.String) } });

const isSame = (one: string, other: string) => one.toLowerCase() === other.toLowerCase();

interface Reads {
	readonly first: AsyncResult.AsyncResult<Choices, unknown>;
	readonly found: AsyncResult.AsyncResult<Choices, unknown>;
}

const wordsIn = ({ first, found }: Reads, tags: List): List => [
	...new Set([
		...[first, found].flatMap((result) =>
			Option.match(AsyncResult.value(result), {
				onNone: () => [],
				onSome: ({ entries }) => entries.map(({ label }) => label)
			})
		),
		...tags
	])
];

const isFull = (tags: List, most: number | undefined) => most !== undefined && tags.length >= most;

const withTerm = (tags: List, term: string, most: number | undefined, reads: Reads): List => {
	const tag = wordsIn(reads, tags).find((word) => isSame(word, term)) ?? term;
	return term === '' || tags.includes(tag) || isFull(tags, most) ? tags : [...tags, tag];
};

const TagPicker = Html.component({
	name: 'TagPicker',
	props: Schema.Struct({
		id: Schema.String,
		resource: Schema.String,
		form: Schema.String,
		field: Schema.String,
		follows: Schema.UndefinedOr(Follows),
		title: Schema.String,
		tags: Schema.Array(Schema.String),
		most: Schema.UndefinedOr(Schema.Int),
		readonly: Schema.Boolean,
		invalid: Schema.Boolean,
		describedBy: Schema.UndefinedOr(Schema.String),
		autofocus: Schema.Boolean
	}),
	model: Schema.Struct({ term: Schema.String, chips: Schema.Array(Schema.String) }),
	message: TagMessage,
	events: TagEvents,
	restore: false,
	queries: {
		first: {
			query: ReadChoices,
			args: ({ props: { resource, form, field, follows } }) => ({
				resource,
				form,
				field,
				follows,
				search: ''
			})
		},
		found: {
			query: ReadChoices,
			debounce: '300 millis',
			args: ({ props: { resource, form, field, follows }, model: { term }, queries: { first } }) =>
				term !== '' && Option.exists(AsyncResult.value(first), ({ complete }) => !complete)
					? { resource, form, field, follows, search: term }
					: undefined
		}
	}
}).make({
	init: ({ props: { tags } }) => ({ term: '', chips: tags }),
	update: {
		Opened: ($) => {
			const { resource, form, field, follows } = $.props;
			return $.run(ReadAgain.make({ asked: { resource, form, field, follows, search: '' } }));
		},
		Typed: ($, { text }) => {
			const term = text.trim();
			const chips = $.model.term === '' ? $.props.tags : $.model.chips;
			const tags = withTerm(chips, term, $.props.most, $.queries);
			return $.evolve({ term, chips }).emit(TagEvents.Picked({ tags }));
		},
		Picked: ($, { tags: chips, text }) => {
			const term = text.trim();
			const tags = withTerm(chips, term, $.props.most, $.queries);
			return $.evolve({ term, chips }).emit(TagEvents.Picked({ tags }));
		},
		Left: ($) => {
			const { term, chips } = $.model;
			if (term === '') return $.model;
			const tags = withTerm(chips, term, $.props.most, $.queries);
			const next = $.evolve({ term: '' });
			return Equal.equals(tags, $.props.tags) ? next : next.emit(TagEvents.Picked({ tags }));
		}
	},
	view: (h, { term, chips }) => {
		const { id, title, most, readonly, invalid, describedBy, autofocus } = h.props;
		const { first } = h.queries;
		const tags = term === '' ? h.props.tags : chips;
		const isWanted = (word: string) => isSame(word, term);
		const words = wordsIn(h.queries, tags).filter((word) => folded(word).includes(folded(term)));
		const isNew = term !== '' && !words.some(isWanted);
		const refusalOf = (word: string) => {
			if (tags.includes(word)) return term === '' ? undefined : 'Already added';
			return isFull(tags, most) ? `At most ${most} ${most === 1 ? 'tag' : 'tags'}` : undefined;
		};
		const itemOf = (word: string) => {
			const refused = refusalOf(word);
			return { value: word, label: word, ...(refused !== undefined && { refused }) };
		};
		const items = [
			...(isNew ? [{ ...itemOf(term), detail: 'New tag' }] : []),
			...[...words.filter(isWanted), ...words.filter((word) => !isWanted(word))].map(itemOf)
		];
		const isWaiting = AsyncResult.isInitial(first);
		return MultiCombobox(h, {
			key: 'tags',
			props: {
				id,
				label: title,
				placeholder: 'Type a tag',
				empty: isWaiting
					? 'Loading...'
					: AsyncResult.isFailure(first) && !isRefused(first)
						? 'Failed to load. Trying again.'
						: 'Type a new tag.',
				items,
				chosen: tags.map((word) => ({ value: word, label: word })),
				filtered: true,
				readonly,
				invalid,
				describedBy,
				autofocus
			},
			onEmit: {
				Opened: () => TagMessage.Opened(),
				Typed: ({ text }) => TagMessage.Typed({ text }),
				Picked: ({ values, text }) => TagMessage.Picked({ tags: values, text }),
				Left: () => TagMessage.Left()
			}
		});
	}
});

export const TagsInput = <Msg>(h: Html.H<Msg>, entered: Entered<Msg>) => {
	if (entered.readOnly) return LockedInput(h, entered);
	const { field, id, draft, resource, form, follows, busy, autofocus, onChange } = entered;
	const { options, invalid, describedBy } = controlOf(entered);
	return Field(
		h,
		options,
		TagPicker(h, {
			key: field.id,
			props: {
				id,
				resource,
				form,
				field: field.id,
				follows,
				title: field.title,
				tags: listIn(draft),
				most: field.most,
				readonly: busy,
				invalid,
				describedBy,
				autofocus
			},
			onEmit: { Picked: ({ tags }) => onChange(draftOf(tags)) }
		})
	);
};
