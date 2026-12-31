import * as Schema from 'effect/Schema';
import { UiSchema } from 'effect/ui';
import { Html, HtmlCommand } from 'effect/ui/html';
import { Menu } from 'effect/ui/kit';
import { Anchor, anchorLabel, Destination } from '../anchor.ts';
import { Button } from './button.ts';
import {
	ChevronDownIcon,
	EllipsisVerticalIcon,
	ExternalLinkIcon,
	Icon,
	IconShapes
} from './icon.ts';
import { cn } from './utils.ts';

const MenuMessage = UiSchema.TaggedEnum({
	RequestedOpen: {},
	RequestedClose: {},
	Chose: { value: Schema.String },
	ReturnedFocus: { value: Schema.String }
});

const Trigger = Html.ref('DropdownMenu.trigger', 'button');

export const MENU_ITEM =
	'flex cursor-default items-center gap-2 rounded-sm px-2 py-1.5 text-sm whitespace-nowrap outline-hidden select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground';
export const MENU_POPUP =
	'min-w-32 rounded-md bg-popover p-1 text-popover-foreground shadow-md ring-1 ring-foreground/10 outline-hidden transition-opacity duration-100 data-ending-style:opacity-0 data-starting-style:opacity-0';
export const MENU_SEPARATOR = '-mx-1 my-1 h-px bg-border';
const HINT = 'text-xs text-pretty text-muted-foreground';
const FOOT = 'text-xs text-pretty text-muted-foreground in-data-[side=top]:order-first';
export const MENU_POSITIONER = 'z-50 overflow-visible border-0 bg-transparent p-0 outline-hidden';

const placeOfIcon = <Msg>(h: Html.H<Msg>) =>
	Icon(h, ExternalLinkIcon, 'invisible ml-auto size-3.5');

const MenuEvents = UiSchema.TaggedEnum({ Opened: {}, Picked: { value: Schema.String } });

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

export const DropdownMenu = Html.component({
	name: 'DropdownMenu',
	props: Schema.Struct({
		label: Schema.String,
		subject: Schema.optionalKey(Schema.String),
		text: Schema.optional(Schema.String),
		beside: Schema.optionalKey(Schema.String),
		variant: Schema.Literals(['ghost', 'outline']),
		size: Schema.Literals(['default', 'sm', 'icon', 'icon-sm']),
		align: Schema.optionalKey(Schema.Literals(['start', 'end'])),
		items: Schema.Array(MenuItem)
	}),
	model: Schema.Struct({ open: Schema.Boolean }),
	message: MenuMessage,
	events: MenuEvents,
	restore: false
}).make({
	init: () => ({ open: false }),
	onPropsChange: ({ subject }, previous) =>
		subject === previous.subject ? undefined : MenuMessage.RequestedClose(),
	update: {
		RequestedOpen: ($) => $.evolve({ open: true }).emit(MenuEvents.Opened()),
		RequestedClose: ($) => $.evolve({ open: false }),
		Chose: ($, { value }) =>
			$.run(
				HtmlCommand.focus(Trigger, () => MenuMessage.ReturnedFocus({ value }), {
					preventScroll: true
				})
			),
		ReturnedFocus: ($, { value }) => $.emit(MenuEvents.Picked({ value }))
	},
	view: (h, { open }) =>
		Menu(h, {
			props: {
				open,
				items: h.props.items.map(({ value, label, note, closed }) => ({
					value,
					label,
					...((closed || note !== undefined) && { disabled: true })
				})),
				align: h.props.align ?? 'end',
				sideOffset: 4
			},
			onEmit: {
				RequestedOpen: () => MenuMessage.RequestedOpen(),
				RequestedClose: () => MenuMessage.RequestedClose(),
				Picked: ({ value }) =>
					h.props.items.some((item) => item.value === value && item.link)
						? undefined
						: MenuMessage.Chose({ value }),
				Highlighted: () => undefined,
				RequestedQuery: () => undefined,
				Settled: () => undefined
			},
			view: (menu) =>
				h.div.class('contents').children(
					Button(h, {
						variant: h.props.variant,
						size: h.props.size,
						element: menu.trigger({ element: h.button.ref(Trigger) })
					})
						.attr('aria-label', h.props.label)
						.children(
							h.props.text === undefined
								? Icon(h, EllipsisVerticalIcon)
								: [
										h.props.text,
										h.props.beside !== undefined &&
											h.span
												.class(
													'rounded-full bg-muted px-1.75 text-xs leading-4.5 tabular-nums dark:bg-foreground/10'
												)
												.children(h.props.beside),
										Icon(h, ChevronDownIcon)
									]
						),
					menu.positioner(h.div.class(MENU_POSITIONER)).children(
						menu
							.popup(h.div.class(cn(MENU_POPUP, 'flex flex-col text-left')))
							.attr('data-slot', 'dropdown-menu-content')
							.children(
								h.props.items.flatMap(
									({
										value,
										label,
										danger,
										apart,
										icon,
										closed,
										atFoot,
										note,
										hint,
										link,
										keepsIcon,
										beside
									}) => [
										...(apart ? [menu.separator(h.div.class(MENU_SEPARATOR))] : []),
										link
											? menu
													.linkItem({
														element: Anchor(h, link).class(MENU_ITEM),
														value,
														closeOnClick: true
													})
													.children(
														anchorLabel(h, label, link),
														beside !== undefined && [
															' ',
															h.span
																.class('ml-auto pl-6 text-xs font-medium tabular-nums')
																.children(beside)
														],
														keepsIcon && link.opens === 'here' && placeOfIcon(h)
													)
											: menu
													.item({
														element: h.div.class(
															cn(
																MENU_ITEM,
																'data-[variant=destructive]:text-destructive-text data-[variant=destructive]:data-highlighted:bg-destructive/10 dark:data-[variant=destructive]:data-highlighted:bg-destructive/20',
																'max-w-64 wrap-anywhere whitespace-normal',
																note !== undefined && 'flex-col items-start gap-0.5',
																atFoot && [FOOT, h.props.items.length > 1 && 'w-0 min-w-full']
															)
														),
														value
													})
													.attr('data-variant', danger ? 'destructive' : 'default')
													.children(
														icon && Icon(h, icon, cn('size-4', !danger && 'text-muted-foreground')),
														note === undefined
															? closed && !atFoot
																? h.span.class('opacity-50').children(label)
																: hint
																	? h.span
																			.class('flex flex-col gap-0.5')
																			.children(label, h.span.class(HINT).children(hint))
																	: label
															: [
																	h.span.class('opacity-50').children(label),
																	h.span.class(HINT).children(note)
																],
														keepsIcon && placeOfIcon(h)
													)
									]
								)
							)
					)
				)
		})
});
