import * as Equal from 'effect/Equal';
import * as Option from 'effect/Option';
import * as AsyncResult from 'effect/reactivity/AsyncResult';
import * as Schema from 'effect/Schema';
import { UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { Combobox } from '#repo/components/internal';
import { languageOf } from '#repo/core/internal';
import { Choice, Follows, isRefused, ReadChoices } from './choices.ts';
import { initialsOf } from './initials.ts';
import { addingIn, isAt, NewRecordsKept, NewRecordsMessage, offerIn } from './new-records.ts';
import { Language, NONE } from './parts.ts';

const FEW = 7;

const PickerMessage = UiSchema.TaggedEnum({
	Typed: { text: Schema.String },
	Picked: { choice: Choice },
	Added: { text: Schema.String },
	Received: {}
});

const Taken = Schema.Struct({ form: Schema.String, follows: Follows, choice: Choice });

const PickerEvents = UiSchema.TaggedEnum({ Picked: { choice: Choice }, Asked: {} });

export const Picker = Html.component({
	name: 'Picker',
	props: Schema.Struct({
		id: Schema.String,
		resource: Schema.String,
		form: Schema.String,
		field: Schema.String,
		follows: Follows,
		title: Schema.String,
		placeholder: Schema.String,
		optional: Schema.Boolean,
		avatars: Schema.Boolean,
		languages: Schema.Array(Language),
		value: Schema.String,
		label: Schema.String,
		disabled: Schema.Boolean,
		readonly: Schema.Boolean,
		invalid: Schema.Boolean,
		describedBy: Schema.UndefinedOr(Schema.String),
		autofocus: Schema.Boolean,
		opens: Schema.Boolean,
		adds: Schema.optional(Schema.String)
	}),
	model: Schema.Struct({ term: Schema.String, taken: Schema.Array(Taken) }),
	message: PickerMessage,
	events: PickerEvents,
	reads: {
		news: {
			provider: NewRecordsKept,
			optional: true,
			onChange: ({ chosen }) => (chosen ? PickerMessage.Received() : undefined)
		}
	},
	restore: false,
	queries: {
		first: {
			query: ReadChoices,
			args: ({ props: { resource, form, field, follows, disabled } }) =>
				disabled ? undefined : { resource, form, field, follows, search: '' },
			dropPrevious: true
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
	init: () => ({ term: '', taken: [] }),
	update: {
		Typed: ($, { text }) => $.evolve({ term: () => text.trim() }),
		Picked: ($, { choice }) => {
			const { form, follows, value, label } = $.props;
			const now = [{ id: value, label }, choice].map((choice) => ({ form, follows, choice }));
			return $.evolve({ taken: (taken) => [...taken, ...now] }).emit(
				PickerEvents.Picked({ choice })
			);
		},
		Added: ($, { text }) => {
			const { id, resource, form, field, follows, value, adds = '' } = $.props;
			const wanted = { form, at: id, resource, field, follows, draft: value, to: adds, text };
			return $.send(NewRecordsKept, NewRecordsMessage.Asked({ wanted })).emit(PickerEvents.Asked());
		},
		Received: ($) => {
			const chosen = $.reads.news?.chosen;
			if (!chosen || !isAt(chosen, { form: $.props.form, at: $.props.id })) return $.model;
			const { form, follows } = $.props;
			const { choice } = chosen;
			return $.evolve({ taken: (taken) => [...taken, { form, follows, choice }] })
				.send(NewRecordsKept, NewRecordsMessage.Took())
				.emit(PickerEvents.Picked({ choice }));
		}
	},
	view: (h, { term, taken }) => {
		const { title, optional, avatars, languages, form, follows, value, label, ...control } =
			h.props;
		const offer = offerIn(h.reads.news, h.props.adds);
		const first = Option.getOrUndefined(AsyncResult.value(h.queries.first));
		const asks = term !== '' && first?.complete === false;
		const answer = asks ? h.queries.found : h.queries.first;
		const settled = AsyncResult.isSuccess(answer) && !(asks && answer.waiting);
		const found = Option.getOrUndefined(AsyncResult.value(answer))?.entries ?? first?.entries ?? [];
		const own = taken.flatMap((each) =>
			each.form === form && Equal.equals(each.follows, follows) ? [each.choice] : []
		);
		const known = [...found, ...own, { id: value, label }];
		const offered = known.filter(
			({ id, label }, index) =>
				id !== '' && label !== '' && known.findIndex((each) => each.id === id) === index
		);
		const choices = asks || !first ? found : offered;
		const itemOf = ({ id, label }: typeof Choice.Type) => ({
			value: id,
			label,
			lang: languageOf(languages, label)?.code,
			...(avatars && { initials: initialsOf(label) })
		});
		const chosen = value === '' ? null : (known.find(({ id }) => id === value) ?? null);
		return Combobox(h, {
			key: 'choices',
			props: {
				id: control.id,
				label: title,
				placeholder: control.placeholder,
				empty: isRefused(answer)
					? 'You do not have the right to see these.'
					: AsyncResult.isFailure(answer)
						? 'Failed to load. Trying again.'
						: settled
							? 'No matches.'
							: 'Loading...',
				items: [...(optional && chosen && !asks ? [NONE] : []), ...choices.map(itemOf)],
				chosen: chosen && itemOf(chosen),
				filtered: asks && settled,
				searchable: offer?.may === true || !first?.complete || first.entries.length > FEW,
				disabled: control.disabled,
				readonly: control.readonly,
				invalid: control.invalid,
				describedBy: control.describedBy,
				autofocus: control.autofocus,
				opens: control.opens,
				...addingIn(offer, settled)
			},
			onEmit: {
				Typed: ({ text }) => PickerMessage.Typed({ text }),
				Added: ({ text }) => PickerMessage.Added({ text }),
				Picked: ({ value }) =>
					PickerMessage.Picked({
						choice: choices.find(({ id }) => id === value) ?? { id: value, label: '' }
					})
			}
		});
	}
});
