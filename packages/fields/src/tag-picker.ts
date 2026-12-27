import * as Option from 'effect/Option';
import * as AsyncResult from 'effect/reactivity/AsyncResult';
import * as Schema from 'effect/Schema';
import { UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { MultiCombobox } from '#repo/components/internal';
import { Follows, isRefused, ReadChoices } from './choices.ts';

const TagMessage = UiSchema.TaggedEnum({
	Typed: { text: Schema.String },
	Picked: { tags: Schema.Array(Schema.String) }
});

const TagEvents = UiSchema.TaggedEnum({ Picked: { tags: Schema.Array(Schema.String) } });

const folded = (text: string) => text.toLowerCase();

export const TagPicker = Html.component({
	name: 'TagPicker',
	props: Schema.Struct({
		id: Schema.String,
		resource: Schema.String,
		form: Schema.String,
		field: Schema.String,
		follows: Follows,
		title: Schema.String,
		tags: Schema.Array(Schema.String),
		most: Schema.UndefinedOr(Schema.Int),
		readonly: Schema.Boolean,
		invalid: Schema.Boolean,
		describedBy: Schema.UndefinedOr(Schema.String),
		autofocus: Schema.Boolean
	}),
	model: Schema.Struct({ term: Schema.String }),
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
	init: () => ({ term: '' }),
	update: {
		Typed: ($, { text }) => $.evolve({ term: () => text.trim() }),
		Picked: ($, { tags }) => $.emit(TagEvents.Picked({ tags }))
	},
	view: (h, { term }) => {
		const { id, title, tags, most, readonly, invalid, describedBy, autofocus } = h.props;
		const { first, found } = h.queries;
		const offered = [first, found].flatMap((result) =>
			Option.match(AsyncResult.value(result), {
				onNone: () => [],
				onSome: ({ entries }) => entries.map(({ label }) => label)
			})
		);
		const wanted = folded(term);
		const isSame = (word: string) => folded(word) === wanted;
		const words = [...new Set([...offered, ...tags])].filter((word) =>
			folded(word).includes(wanted)
		);
		const isNew = term !== '' && !words.some(isSame);
		const isFull = most !== undefined && tags.length >= most;
		const refusalOf = (word: string) => {
			if (tags.includes(word)) return term === '' ? undefined : 'Already added';
			return isFull ? `At most ${most} ${most === 1 ? 'tag' : 'tags'}` : undefined;
		};
		const itemOf = (word: string) => {
			const refused = refusalOf(word);
			return { value: word, label: word, ...(refused !== undefined && { refused }) };
		};
		const items = [
			...(isNew ? [{ ...itemOf(term), detail: 'New tag' }] : []),
			...[...words.filter(isSame), ...words.filter((word) => !isSame(word))].map(itemOf)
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
				Typed: ({ text }) => TagMessage.Typed({ text }),
				Picked: ({ values }) => TagMessage.Picked({ tags: values })
			}
		});
	}
});
