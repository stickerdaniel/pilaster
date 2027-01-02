import * as Equal from 'effect/Equal';
import * as Option from 'effect/Option';
import * as AsyncResult from 'effect/reactivity/AsyncResult';
import * as Schema from 'effect/Schema';
import { UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { Combobox, ListSide, NEW } from '#repo/components/internal';
import { languageOf } from '#repo/core/internal';
import { Choice, Follows, isRefused, ReadAgain, ReadChoices } from './choices.ts';
import { initialsOf } from './initials.ts';
import { Language, NONE, noneText, Offered } from './parts.ts';

const FEW = 7;

const PickerMessage = UiSchema.TaggedEnum({
	Opened: {},
	Typed: { text: Schema.String },
	Picked: { choice: Choice }
});

const Taken = Schema.Struct({
	form: Schema.String,
	follows: Schema.UndefinedOr(Follows),
	choice: Choice
});

const PickerEvents = UiSchema.TaggedEnum({ Opened: {}, Picked: { choice: Choice } });

export const Picker = Html.component({
	name: 'Picker',
	props: Schema.Struct({
		id: Schema.String,
		resource: Schema.String,
		form: Schema.String,
		field: Schema.String,
		follows: Schema.UndefinedOr(Follows),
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
		side: ListSide,
		offer: Offered,
		because: Schema.optional(Schema.String)
	}),
	model: Schema.Struct({ term: Schema.String, taken: Schema.Array(Taken) }),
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
	init: () => ({ term: '', taken: [] }),
	update: {
		Opened: ($, opened) => {
			const { resource, form, field, follows } = $.props;
			return $.emit(opened).run(
				ReadAgain.make({ asked: { resource, form, field, follows, search: '' } })
			);
		},
		Typed: ($, { text }) => $.evolve({ term: () => text.trim() }),
		Picked: ($, { choice }) => {
			const { form, follows, value, label } = $.props;
			const now = [{ id: value, label }, choice].map((choice) => ({ form, follows, choice }));
			return $.evolve({ taken: (taken) => [...taken, ...now] }).emit(
				PickerEvents.Picked({ choice })
			);
		}
	},
	view: (h, { term, taken }) => {
		const { title, optional, avatars, languages, form, follows, value, label, offer, ...control } =
			h.props;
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
				id !== NEW &&
				id !== '' &&
				label !== '' &&
				known.findIndex((each) => each.id === id) === index
		);
		const choices = asks || !first ? found : offered;
		const itemOf = ({ id, label, detail }: typeof Choice.Type) => ({
			value: id,
			label,
			lang: languageOf(languages, label)?.code,
			...(detail !== undefined && { detail }),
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
							? noneText(h.props, first)
							: 'Loading...',
				items: [
					...(optional && chosen && !asks ? [NONE] : []),
					...choices.map(itemOf),
					...(offer?.row ? [offer.row(term, settled)] : [])
				],
				chosen: chosen && itemOf(chosen),
				filtered: asks && settled,
				searchable: term !== '' || !!offer?.row || !first?.complete || first.entries.length > FEW,
				disabled: control.disabled,
				readonly: control.readonly,
				invalid: control.invalid,
				describedBy: control.describedBy,
				autofocus: control.autofocus,
				opens: control.opens,
				side: control.side
			},
			onEmit: {
				Opened: () => PickerMessage.Opened(),
				Typed: ({ text }) => PickerMessage.Typed({ text }),
				Picked: ({ value }) =>
					PickerMessage.Picked({
						choice: choices.find(({ id }) => id === value) ?? { id: value, label: value && term }
					})
			}
		});
	}
});
