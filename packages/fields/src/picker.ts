import * as Option from 'effect/Option';
import * as AsyncResult from 'effect/reactivity/AsyncResult';
import * as Schema from 'effect/Schema';
import { UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { Combobox } from '#repo/components';
import { Choice, Follows, isRefused, ReadChoices } from './choices.ts';
import { initialsOf } from './initials.ts';
import { NONE } from './parts.ts';

const FEW = 7;

const PickerMessage = UiSchema.TaggedEnum({
	Typed: { text: Schema.String },
	Picked: { choice: Choice }
});

const PickerEvents = UiSchema.TaggedEnum({ Picked: { choice: Choice } });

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
		value: Schema.String,
		label: Schema.String,
		kept: Schema.Array(Choice),
		disabled: Schema.Boolean,
		readonly: Schema.Boolean,
		invalid: Schema.Boolean,
		describedBy: Schema.UndefinedOr(Schema.String),
		autofocus: Schema.Boolean
	}),
	model: Schema.Struct({ term: Schema.String, picked: Schema.NullOr(Choice) }),
	message: PickerMessage,
	events: PickerEvents,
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
	init: () => ({ term: '', picked: null }),
	update: {
		Typed: ($, { text }) => $.evolve({ term: () => text.trim() }),
		Picked: ($, { choice }) =>
			$.evolve({ picked: () => choice }).emit(PickerEvents.Picked({ choice }))
	},
	view: (h, { term, picked }) => {
		const { title, optional, avatars, value, label, kept, ...control } = h.props;
		const first = Option.getOrUndefined(AsyncResult.value(h.queries.first));
		const asks = term !== '' && first?.complete === false;
		const answer = asks ? h.queries.found : h.queries.first;
		const settled = AsyncResult.isSuccess(answer) && !(asks && answer.waiting);
		const found = Option.getOrUndefined(AsyncResult.value(answer))?.entries ?? first?.entries ?? [];
		const lost = kept.filter(({ id }) => !found.some((choice) => choice.id === id));
		const choices = asks ? found : [...found, ...lost];
		const itemOf = ({ id, label }: typeof Choice.Type) => ({
			value: id,
			label,
			...(avatars && { initials: initialsOf(label) })
		});
		const chosen =
			value === ''
				? null
				: ([...choices, picked].find((choice) => choice?.id === value) ?? { id: value, label });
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
				searchable: !first?.complete || first.entries.length > FEW,
				disabled: control.disabled,
				readonly: control.readonly,
				invalid: control.invalid,
				describedBy: control.describedBy,
				autofocus: control.autofocus
			},
			onEmit: {
				Typed: ({ text }) => PickerMessage.Typed({ text }),
				Picked: ({ value }) =>
					PickerMessage.Picked({
						choice: choices.find(({ id }) => id === value) ?? { id: value, label: '' }
					})
			}
		});
	}
});
