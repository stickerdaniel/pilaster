import * as Schema from 'effect/Schema';
import { UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { Menu } from 'effect/ui/kit';
import { Button } from './button.ts';
import { EllipsisVerticalIcon, Icon } from './icon.ts';

const MenuMessage = UiSchema.TaggedEnum({
	RequestedOpen: {},
	RequestedClose: {},
	Chose: { value: Schema.String }
});

const MenuEvents = UiSchema.TaggedEnum({ Picked: { value: Schema.String } });

const MenuItem = Schema.Struct({
	value: Schema.String,
	label: Schema.String,
	danger: Schema.Boolean
});

export const DropdownMenu = Html.component({
	name: 'DropdownMenu',
	props: Schema.Struct({
		label: Schema.String,
		variant: Schema.Literals(['ghost', 'outline']),
		size: Schema.Literals(['icon', 'icon-sm']),
		items: Schema.Array(MenuItem)
	}),
	model: Schema.Struct({ open: Schema.Boolean }),
	message: MenuMessage,
	events: MenuEvents,
	restore: false
}).make({
	init: () => ({ open: false }),
	update: {
		RequestedOpen: ($) => $.evolve({ open: true }),
		RequestedClose: ($) => $.evolve({ open: false }),
		Chose: ($, { value }) => $.emit(MenuEvents.Picked({ value }))
	},
	view: (h, { open }) =>
		Menu(h, {
			props: { open, items: h.props.items, align: 'end', sideOffset: 4 },
			onEmit: {
				RequestedOpen: () => MenuMessage.RequestedOpen(),
				RequestedClose: () => MenuMessage.RequestedClose(),
				Picked: ({ value }) => MenuMessage.Chose({ value }),
				Highlighted: () => undefined,
				RequestedQuery: () => undefined,
				Settled: () => undefined
			},
			view: (menu) =>
				h.div.class('contents').children(
					Button(h, {
						variant: h.props.variant,
						size: h.props.size,
						element: menu.trigger({ element: h.button })
					})
						.attr('aria-label', h.props.label)
						.children(Icon(h, EllipsisVerticalIcon)),
					menu
						.positioner(
							h.div.class('z-50 overflow-visible border-0 bg-transparent p-0 outline-hidden')
						)
						.children(
							menu
								.popup(
									h.div.class(
										'min-w-32 rounded-md bg-popover p-1 text-popover-foreground shadow-md ring-1 ring-foreground/10 outline-hidden transition-opacity duration-100 data-ending-style:opacity-0 data-starting-style:opacity-0'
									)
								)
								.attr('data-slot', 'dropdown-menu-content')
								.children(
									h.props.items.map(({ value, label, danger }) =>
										menu
											.item({
												element: h.div.class(
													'flex cursor-default items-center gap-2 rounded-sm px-2 py-1.5 text-sm whitespace-nowrap outline-hidden select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground data-[variant=destructive]:text-destructive-text data-[variant=destructive]:data-highlighted:bg-destructive/10 dark:data-[variant=destructive]:data-highlighted:bg-destructive/20'
												),
												value
											})
											.attr('data-variant', danger ? 'destructive' : 'default')
											.children(label)
									)
								)
						)
				)
		})
});
