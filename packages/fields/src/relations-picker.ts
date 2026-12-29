import * as Option from 'effect/Option';
import * as AsyncResult from 'effect/reactivity/AsyncResult';
import * as Schema from 'effect/Schema';
import { UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { MultiCombobox } from '#repo/components/internal';
import { labelOfList, languageOf } from '#repo/core/internal';
import { Choice, isRefused, ReadChoices } from './choices.ts';
import { draftOf } from './list.ts';
import { addingIn, isAt, NewRecordsKept, NewRecordsMessage, offerIn } from './new-records.ts';
import { Language } from './parts.ts';

const Ids = Schema.Array(Schema.String);
const Taken = Schema.Struct({ form: Schema.String, choice: Choice });

const RelationsMessage = UiSchema.TaggedEnum({
	Typed: { text: Schema.String },
	Picked: { ids: Ids, known: Schema.Array(Choice), text: Schema.String },
	Added: { text: Schema.String },
	Received: {}
});

const RelationsEvents = UiSchema.TaggedEnum({
	Picked: { ids: Ids, label: Schema.String },
	Asked: {}
});

export const RelationsPicker = Html.component({
	name: 'RelationsPicker',
	props: Schema.Struct({
		id: Schema.String,
		resource: Schema.String,
		form: Schema.String,
		field: Schema.String,
		title: Schema.String,
		languages: Schema.Array(Language),
		chosen: Schema.Array(Choice),
		most: Schema.UndefinedOr(Schema.Int),
		readonly: Schema.Boolean,
		invalid: Schema.Boolean,
		describedBy: Schema.UndefinedOr(Schema.String),
		autofocus: Schema.Boolean,
		adds: Schema.optional(Schema.String)
	}),
	model: Schema.Struct({ term: Schema.String, taken: Schema.Array(Taken) }),
	message: RelationsMessage,
	events: RelationsEvents,
	reads: {
		news: {
			provider: NewRecordsKept,
			optional: true,
			onChange: ({ chosen }) => (chosen ? RelationsMessage.Received() : undefined)
		}
	},
	restore: false,
	queries: {
		first: {
			query: ReadChoices,
			args: ({ props: { resource, form, field } }) => ({
				resource,
				form,
				field,
				follows: {},
				search: ''
			})
		},
		found: {
			query: ReadChoices,
			debounce: '300 millis',
			args: ({ props: { resource, form, field }, model: { term }, queries: { first } }) =>
				term !== '' && Option.exists(AsyncResult.value(first), ({ complete }) => !complete)
					? { resource, form, field, follows: {}, search: term }
					: undefined
		}
	}
}).make({
	init: () => ({ term: '', taken: [] }),
	update: {
		Typed: ($, { text }) => $.evolve({ term: () => text.trim() }),
		Picked: ($, { ids, known, text }) => {
			const chosen = known.filter(({ id }) => ids.includes(id));
			const label = labelOfList(chosen.map(({ id, label }) => [id, label]));
			const { form } = $.props;
			const now = $.props.chosen.map((choice) => ({ form, choice }));
			return $.evolve({ term: text.trim(), taken: (taken) => [...taken, ...now] }).emit(
				RelationsEvents.Picked({ ids: ids.toSorted(), label })
			);
		},
		Added: ($, { text }) => {
			const { id, resource, form, field, chosen, adds = '' } = $.props;
			const draft = draftOf(chosen.map(({ id }) => id).sort());
			const wanted = { form, at: id, resource, field, follows: {}, draft, to: adds, text };
			return $.evolve({ term: '' })
				.send(NewRecordsKept, NewRecordsMessage.Asked({ wanted }))
				.emit(RelationsEvents.Asked());
		},
		Received: ($) => {
			const chosen = $.reads.news?.chosen;
			if (!chosen || !isAt(chosen, { form: $.props.form, at: $.props.id })) return $.model;
			const others = $.props.chosen.filter(({ id }) => id !== chosen.choice.id);
			const all = [...others, chosen.choice];
			return $.send(NewRecordsKept, NewRecordsMessage.Took()).emit(
				RelationsEvents.Picked({
					ids: all.map(({ id }) => id).sort(),
					label: labelOfList(all.map(({ id, label }) => [id, label]))
				})
			);
		}
	},
	view: (h, { term, taken }) => {
		const { id, form, title, languages, chosen, most, ...control } = h.props;
		const first = Option.getOrUndefined(AsyncResult.value(h.queries.first));
		const asks = term !== '' && first?.complete === false;
		const answer = asks ? h.queries.found : h.queries.first;
		const settled = AsyncResult.isSuccess(answer) && !(asks && answer.waiting);
		const found = Option.getOrUndefined(AsyncResult.value(answer))?.entries ?? first?.entries ?? [];
		const own = taken.flatMap((each) => (each.form === form ? [each.choice] : []));
		const known = [...found, ...chosen, ...own].filter(
			({ id }, index, all) => all.findIndex((each) => each.id === id) === index
		);
		const isFull = most !== undefined && chosen.length >= most;
		const offer = isFull ? undefined : offerIn(h.reads.news, h.props.adds);
		const isChosen = (id: string) => chosen.some((each) => each.id === id);
		const itemOf = ({ id, label }: typeof Choice.Type) => ({
			value: id,
			label,
			lang: languageOf(languages, label)?.code,
			...(isFull && !isChosen(id) && { refused: `At most ${most}` })
		});
		return MultiCombobox(h, {
			key: 'choices',
			props: {
				id,
				label: title,
				placeholder: 'Choose...',
				empty: isRefused(answer)
					? 'You do not have the right to see these.'
					: AsyncResult.isFailure(answer)
						? 'Failed to load. Trying again.'
						: settled
							? 'No matches.'
							: 'Loading...',
				items: (asks || !first ? found : known).map(itemOf),
				chosen: chosen.map(itemOf),
				filtered: asks && settled,
				readonly: control.readonly,
				invalid: control.invalid,
				describedBy: control.describedBy,
				autofocus: control.autofocus,
				...addingIn(offer, settled)
			},
			onEmit: {
				Typed: ({ text }) => RelationsMessage.Typed({ text }),
				Picked: ({ values, text }) => RelationsMessage.Picked({ ids: values, known, text }),
				Added: ({ text }) => RelationsMessage.Added({ text }),
				Left: () => RelationsMessage.Typed({ text: '' })
			}
		});
	}
});
