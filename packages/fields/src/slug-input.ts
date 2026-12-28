import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import { Command, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { Button, Field, Input } from '#repo/components/internal';
import { controlOf, LineInput, LOCKED } from './parts.ts';
import type { Entered } from './type.ts';

const PLAIN = { type: 'text', autocapitalize: 'none', autocomplete: 'off', spellcheck: 'false' };

const LockMessage = UiSchema.TaggedEnum({ Typed: { draft: Schema.String }, Opened: {} });
const LockEvents = UiSchema.TaggedEnum({ Changed: { draft: Schema.String } });

const FocusOpened = Command.make('FocusOpened', { args: { id: Schema.String } }, ({ id }) =>
	Effect.sync(() => globalThis.document?.getElementById(id)?.focus())
);

const LockedSlug = Html.component({
	name: 'LockedSlug',
	props: Schema.Struct({
		id: Schema.String,
		title: Schema.String,
		draft: Schema.String,
		maxLength: Schema.UndefinedOr(Schema.Number),
		busy: Schema.Boolean,
		autofocus: Schema.Boolean,
		invalid: Schema.Boolean,
		describedBy: Schema.UndefinedOr(Schema.String)
	}),
	model: Schema.Struct({ isLocked: Schema.Boolean }),
	message: LockMessage,
	events: LockEvents,
	restore: false
}).make({
	init: ({ props: { draft } }) => ({ isLocked: draft !== '' }),
	update: {
		Typed: ($, { draft }) => $.emit(LockEvents.Changed({ draft })),
		Opened: ($) =>
			$.set({ isLocked: false }).run(FocusOpened.make({ id: $.props.id }).pipe(Command.asNoop))
	},
	view: (h, { isLocked }) => {
		const { id, title, draft, maxLength, busy, autofocus, invalid, describedBy } = h.props;
		return h.div.class('flex gap-2').children(
			Input(h, {
				class: isLocked ? LOCKED : '',
				props: { value: draft },
				onUpdate: ({ value }) => LockMessage.Typed({ draft: value })
			}).attrs({
				...PLAIN,
				id,
				maxlength: maxLength === undefined ? undefined : String(maxLength),
				autofocus: autofocus ? '' : undefined,
				readonly: isLocked || busy ? '' : undefined,
				'aria-invalid': invalid ? 'true' : undefined,
				'aria-describedby': describedBy
			}),
			isLocked &&
				Button(h, {
					variant: 'outline',
					size: 'default',
					props: { type: 'button', disabled: busy },
					onPress: LockMessage.Opened()
				})
					.attr('aria-label', `Change the ${title.toLowerCase()}`)
					.children('Change')
		);
	}
});

export const SlugInput = <Msg>(h: Html.H<Msg>, entered: Entered<Msg>) => {
	const { field, id, draft, readOnly, busy, autofocus, onChange } = entered;
	const { title, maxLength, isStored } = field;
	if (readOnly || !isStored) return LineInput(h, entered, PLAIN);
	const { options, invalid, describedBy } = controlOf(entered);
	return Field(
		h,
		options,
		LockedSlug(h, {
			key: 'locked',
			props: { id, title, draft, maxLength, busy, autofocus, invalid, describedBy },
			onEmit: { Changed: ({ draft }) => onChange(draft) }
		})
	);
};
