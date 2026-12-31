import * as Schema from 'effect/Schema';
import { UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { CHIP } from './choosing-classes.ts';
import { Drawn } from './combobox.ts';
import { Icon, XIcon } from './icon.ts';
import { hasChoosing, WholeMultiCombobox } from './late-choosing.ts';
import { CHIP_REMOVE } from './trigger-classes.ts';
import { cn } from './utils.ts';
import { Kept, UNTOUCHED, Waiting } from './waiting.ts';

export const MultiComboboxEvents = UiSchema.TaggedEnum({
	Opened: {},
	Typed: { text: Schema.String },
	Picked: { values: Schema.Array(Schema.String), text: Schema.String },
	Left: {}
});

const Item = Schema.Struct({
	value: Schema.String,
	label: Schema.String,
	lang: Schema.optionalKey(Schema.UndefinedOr(Schema.String)),
	detail: Schema.optionalKey(Schema.String),
	refused: Schema.optionalKey(Schema.String),
	...Drawn
});

export const MultiComboboxProps = Schema.Struct({
	id: Schema.String,
	label: Schema.String,
	placeholder: Schema.String,
	empty: Schema.String,
	items: Schema.Array(Item),
	chosen: Schema.Array(Item),
	filtered: Schema.Boolean,
	readonly: Schema.Boolean,
	invalid: Schema.Boolean,
	describedBy: Schema.UndefinedOr(Schema.String),
	autofocus: Schema.Boolean
});

const MultiComboboxMessage = UiSchema.TaggedEnum({
	Took: { kept: Kept },
	Opened: {},
	Typed: { text: Schema.String },
	Picked: { values: Schema.Array(Schema.String), text: Schema.String },
	Left: {}
});

export const MultiCombobox = Html.component({
	name: 'MultiCombobox',
	props: MultiComboboxProps,
	model: Schema.Struct({ kept: Schema.NullOr(Kept) }),
	message: MultiComboboxMessage,
	events: MultiComboboxEvents,
	restore: false
}).make({
	init: () => ({ kept: hasChoosing() ? UNTOUCHED : null }),
	update: {
		Took: ($, { kept }) => $.set({ kept }),
		Opened: ($, opened) => $.emit(opened),
		Typed: ($, typed) => $.emit(typed),
		Picked: ($, picked) => $.emit(picked),
		Left: ($, left) => $.emit(left)
	},
	view: (h, { kept }) => {
		const { id, label, chosen, readonly, invalid, describedBy, autofocus } = h.props;
		if (kept)
			return WholeMultiCombobox(h, {
				key: 'whole',
				props: { ...h.props, kept },
				onEmit: {
					Opened: () => MultiComboboxMessage.Opened(),
					Typed: ({ text }) => MultiComboboxMessage.Typed({ text }),
					Picked: ({ values, text }) => MultiComboboxMessage.Picked({ values, text }),
					Left: () => MultiComboboxMessage.Left()
				},
				fallback: () => h.el('template')
			});
		const without = (gone: string) =>
			chosen.flatMap(({ value }) => (value === gone ? [] : [value]));
		return Waiting(h, {
			key: 'waiting',
			props: {
				id,
				look: 'chips',
				label,
				placeholder: chosen.length === 0 ? h.props.placeholder : undefined,
				loads: true,
				opens: false,
				disabled: false,
				readonly,
				invalid,
				describedBy,
				autofocus
			},
			slots: {
				face: chosen.map(({ value, label, lang }) =>
					h.div
						.key(value)
						.class(cn(CHIP, !readonly && 'pr-0'))
						.attr('data-slot', 'combobox-chip')
						.children(
							h.span.class('min-w-0 truncate').attr('lang', lang).children(label),
							!readonly &&
								h.button
									.class(CHIP_REMOVE)
									.attrs({ type: 'button', tabindex: '-1', 'aria-label': `Remove ${label}` })
									.on('click', MultiComboboxMessage.Picked({ values: without(value), text: '' }))
									.children(Icon(h, XIcon, 'size-3.5'))
						)
				)
			},
			onEmit: {
				Took: ({ kept }) => MultiComboboxMessage.Took({ kept }),
				Typed: ({ text }) => MultiComboboxMessage.Typed({ text }),
				Left: () => MultiComboboxMessage.Left()
			}
		});
	}
});
