import * as Schema from 'effect/Schema';
import { UiSchema, type View } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { Destination } from './anchor.ts';
import { buttonClass } from './shadcn/button.ts';
import { ChevronDownIcon, EllipsisVerticalIcon, Icon, IconShapes } from './icon.ts';
import { hasMenus, WholeMenu } from './late-menus.ts';
import { Kept, UNTOUCHED, Waiting } from './waiting.ts';

export const MenuEvents = UiSchema.TaggedEnum({ Opened: {}, Picked: { value: Schema.String } });

const MenuItem = Schema.Struct({
	value: Schema.String,
	label: Schema.String,
	danger: Schema.Boolean,
	apart: Schema.optionalKey(Schema.Boolean),
	icon: Schema.optionalKey(IconShapes),
	closed: Schema.optionalKey(Schema.Boolean),
	atFoot: Schema.optionalKey(Schema.Boolean),
	note: Schema.optionalKey(Schema.String),
	hint: Schema.optionalKey(Schema.String),
	link: Schema.optionalKey(Destination),
	keepsIcon: Schema.optionalKey(Schema.Boolean),
	beside: Schema.optionalKey(Schema.String)
});

export const MenuProps = Schema.Struct({
	label: Schema.String,
	subject: Schema.optionalKey(Schema.String),
	text: Schema.optional(Schema.String),
	beside: Schema.optionalKey(Schema.String),
	variant: Schema.Literals(['ghost', 'outline']),
	size: Schema.Literals(['default', 'sm', 'icon', 'icon-sm']),
	align: Schema.optionalKey(Schema.Literals(['start', 'end'])),
	holds: Schema.optionalKey(Schema.Boolean),
	items: Schema.Array(MenuItem)
});

export const menuFace = <Msg>(
	h: Html.H<Msg>,
	{ text, beside }: typeof MenuProps.Type
): View.Children<Msg, never> =>
	text === undefined
		? [Icon(h, EllipsisVerticalIcon)]
		: [
				text,
				beside !== undefined &&
					h.span
						.class(
							'rounded-full bg-muted px-1.75 text-xs leading-4.5 tabular-nums dark:bg-foreground/10'
						)
						.children(beside),
				Icon(h, ChevronDownIcon)
			];

const MenuMessage = UiSchema.TaggedEnum({
	Took: { kept: Kept },
	Opened: {},
	Picked: { value: Schema.String }
});

export const DropdownMenu = Html.component({
	name: 'DropdownMenu',
	props: MenuProps,
	model: Schema.Struct({ kept: Schema.NullOr(Kept) }),
	message: MenuMessage,
	events: MenuEvents,
	restore: false
}).make({
	init: () => ({ kept: hasMenus() ? UNTOUCHED : null }),
	update: {
		Took: ($, { kept }) => $.set({ kept }),
		Opened: ($, opened) => $.emit(opened),
		Picked: ($, picked) => $.emit(picked)
	},
	view: (h, { kept }) => {
		const { label, subject, variant, size } = h.props;
		const id = h.id('trigger');
		if (kept)
			return WholeMenu(h, {
				key: 'whole',
				props: { ...h.props, id, kept },
				onEmit: {
					Opened: () => MenuMessage.Opened(),
					Picked: ({ value }) => MenuMessage.Picked({ value })
				},
				fallback: () => h.el('template')
			});
		return Waiting(h, {
			key: 'waiting',
			props: {
				id,
				look: 'menu',
				class: buttonClass({ variant, size }),
				size,
				label,
				subject,
				loads: false,
				opens: false,
				disabled: false,
				readonly: false,
				invalid: false,
				describedBy: undefined
			},
			slots: { face: menuFace(h, h.props) },
			onEmit: {
				Took: ({ kept }) => MenuMessage.Took({ kept }),
				Typed: () => undefined,
				Left: () => undefined
			}
		});
	}
});
