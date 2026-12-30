import * as Schema from 'effect/Schema';
import { UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { SELECT_TEXT } from './choosing-classes.ts';
import { ChevronDownIcon, Icon } from './icon.ts';
import { hasChoosing, WholeSelect } from './late-choosing.ts';
import { Kept, UNTOUCHED, Waiting } from './waiting.ts';

const SelectItem = Schema.Struct({
	value: Schema.String,
	label: Schema.String,
	disabled: Schema.optional(Schema.Boolean)
});

export const SelectEvents = UiSchema.TaggedEnum({ Picked: { value: Schema.String } });

export const SelectProps = Schema.Struct({
	id: Schema.optionalKey(Schema.String),
	label: Schema.optionalKey(Schema.String),
	placeholder: Schema.optionalKey(Schema.String),
	items: Schema.Array(SelectItem),
	value: Schema.NullOr(Schema.String),
	readonly: Schema.optionalKey(Schema.Boolean),
	disabled: Schema.optionalKey(Schema.Boolean),
	opens: Schema.optionalKey(Schema.Boolean),
	loads: Schema.optionalKey(Schema.Literal('at once')),
	invalid: Schema.optionalKey(Schema.Boolean),
	describedBy: Schema.optionalKey(Schema.UndefinedOr(Schema.String)),
	size: Schema.Literals(['default', 'sm']),
	side: Schema.Literals(['top', 'bottom'])
});

const SelectMessage = UiSchema.TaggedEnum({
	Took: { kept: Kept },
	Picked: { value: Schema.String }
});

export const Select = Html.component({
	name: 'Select',
	props: SelectProps,
	model: Schema.Struct({ kept: Schema.NullOr(Kept) }),
	message: SelectMessage,
	events: SelectEvents,
	restore: false
}).make({
	init: ({ props: { opens = false } }) => ({
		kept: hasChoosing() ? { ...UNTOUCHED, opens } : null
	}),
	update: {
		Took: ($, { kept }) => $.set({ kept }),
		Picked: ($, picked) => $.emit(picked)
	},
	view: (h, { kept }) => {
		const { items, value, placeholder, loads, opens = false } = h.props;
		const id = h.props.id ?? h.id('trigger');
		if (kept)
			return WholeSelect(h, {
				key: 'whole',
				props: { ...h.props, id, kept },
				onEmit: { Picked: ({ value }) => SelectMessage.Picked({ value }) },
				fallback: () => h.el('template')
			});
		const isEmpty = value === null || value === '';
		return Waiting(h, {
			key: 'waiting',
			props: {
				id,
				look: 'select',
				size: h.props.size,
				label: h.props.label,
				loads: loads === 'at once',
				opens,
				disabled: h.props.disabled ?? false,
				readonly: h.props.readonly ?? false,
				invalid: h.props.invalid ?? false,
				describedBy: h.props.describedBy
			},
			slots: {
				face: [
					h.span
						.class(SELECT_TEXT)
						.attrs({ 'data-slot': 'select-value', 'data-placeholder': isEmpty ? '' : undefined })
						.children(
							isEmpty ? placeholder : (items.find((item) => item.value === value)?.label ?? value)
						),
					Icon(h, ChevronDownIcon, 'text-muted-foreground')
				]
			},
			onEmit: {
				Took: ({ kept }) => SelectMessage.Took({ kept }),
				Typed: () => undefined,
				Left: () => undefined
			}
		});
	}
});
