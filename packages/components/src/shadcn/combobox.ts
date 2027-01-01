import * as Schema from 'effect/Schema';
import { UiSchema, type Component, type View } from 'effect/ui';
import { Html } from 'effect/ui/html';
import type { Combobox as ComboboxPrimitive } from 'effect/ui/kit';
import { Avatar } from './avatar.ts';
import { ChevronsUpDownIcon, Icon } from './icon.ts';
import { hasChoosing, WholeCombobox } from './late-choosing.ts';
import { Kept, UNTOUCHED, Waiting } from './waiting.ts';

export const ComboboxEvents = UiSchema.TaggedEnum({
	Opened: {},
	Typed: { text: Schema.String },
	Picked: { value: Schema.String }
});

export const ROW =
	'relative flex w-full cursor-default items-center gap-2 rounded-sm py-1.5 pr-8 pl-2 text-sm outline-hidden select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground';

export type ComboboxParts = Component.Headless.Parts<typeof ComboboxPrimitive>;

export const NEW = '+';

type DrawRow = <Msg>(h: Html.H<Msg>, combobox: ComboboxParts) => View.Content<Msg>;
export const Drawn = {
	disabled: Schema.optionalKey(Schema.Boolean),
	draw: Schema.optionalKey(Schema.Unknown as unknown as Schema.Codec<DrawRow, unknown>)
};

const ComboboxItem = Schema.Struct({
	value: Schema.String,
	label: Schema.String,
	lang: Schema.optional(Schema.String),
	initials: Schema.optionalKey(Schema.String),
	detail: Schema.optionalKey(Schema.String),
	...Drawn
});

export const ItemDetail = <Msg>(h: Html.H<Msg>, line: string) =>
	h.span.class('text-xs text-pretty text-muted-foreground').children(line);

export const ListSide = Schema.optional(Schema.Literal('top'));

export const ComboboxProps = Schema.Struct({
	id: Schema.String,
	label: Schema.String,
	placeholder: Schema.String,
	empty: Schema.String,
	items: Schema.Array(ComboboxItem),
	chosen: Schema.NullOr(ComboboxItem),
	filtered: Schema.Boolean,
	searchable: Schema.Boolean,
	disabled: Schema.Boolean,
	readonly: Schema.Boolean,
	invalid: Schema.Boolean,
	describedBy: Schema.UndefinedOr(Schema.String),
	autofocus: Schema.Boolean,
	opens: Schema.optionalKey(Schema.Boolean),
	side: ListSide
});

export const comboboxFace = <Msg>(
	h: Html.H<Msg>,
	{ chosen, placeholder }: Pick<typeof ComboboxProps.Type, 'chosen' | 'placeholder'>
) => [
	h.span.class('flex min-w-0 flex-1 items-center gap-2').children(
		chosen?.initials !== undefined &&
			Avatar(h, { fallback: chosen.initials, class: '-my-0.5 size-6' }),
		h.span
			.class(chosen ? 'truncate' : 'truncate text-muted-foreground')
			.attr('lang', chosen?.lang)
			.children(chosen?.label ?? placeholder)
	),
	Icon(h, ChevronsUpDownIcon, 'text-muted-foreground')
];

const ComboboxMessage = UiSchema.TaggedEnum({
	Took: { kept: Kept },
	Opened: {},
	Typed: { text: Schema.String },
	Picked: { value: Schema.String }
});

export const Combobox = Html.component({
	name: 'Combobox',
	props: ComboboxProps,
	model: Schema.Struct({ kept: Schema.NullOr(Kept) }),
	message: ComboboxMessage,
	events: ComboboxEvents,
	restore: false
}).make({
	init: ({ props: { opens = false } }) => ({
		kept: hasChoosing() ? { ...UNTOUCHED, opens } : null
	}),
	update: {
		Took: ($, { kept }) => $.set({ kept }),
		Opened: ($, opened) => $.emit(opened),
		Typed: ($, typed) => $.emit(typed),
		Picked: ($, picked) => $.emit(picked)
	},
	view: (h, { kept }) => {
		if (kept)
			return WholeCombobox(h, {
				key: 'whole',
				props: { ...h.props, kept },
				onEmit: {
					Opened: () => ComboboxMessage.Opened(),
					Typed: ({ text }) => ComboboxMessage.Typed({ text }),
					Picked: ({ value }) => ComboboxMessage.Picked({ value })
				},
				fallback: () => h.el('template')
			});
		const { id, opens = false, disabled, readonly, invalid, describedBy, autofocus } = h.props;
		return Waiting(h, {
			key: 'waiting',
			props: {
				id,
				look: 'combobox',
				loads: true,
				opens,
				disabled,
				readonly,
				invalid,
				describedBy,
				autofocus
			},
			slots: { face: comboboxFace(h, h.props) },
			onEmit: {
				Took: ({ kept }) => ComboboxMessage.Took({ kept }),
				Typed: () => undefined,
				Left: () => undefined
			}
		});
	}
});
