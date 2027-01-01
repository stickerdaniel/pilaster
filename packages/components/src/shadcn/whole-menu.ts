import * as Schema from 'effect/Schema';
import { Command, Mount, UiSchema } from 'effect/ui';
import { Html, HtmlCommand } from 'effect/ui/html';
import { Menu } from 'effect/ui/kit';
import { Anchor, anchorLabel } from '../anchor.ts';
import { KeepSide, OpenSide } from '../keep-side.ts';
import { Button } from './button.ts';
import { MenuEvents, menuFace, MenuProps } from './dropdown-menu.ts';
import { ExternalLinkIcon, Icon } from './icon.ts';
import { MENU_ITEM, MENU_POPUP, MENU_POSITIONER, MENU_SEPARATOR } from './menu-classes.ts';
import { PressAgain, TakeOver } from './take-over.ts';
import { cn } from './utils.ts';
import { Kept } from './waiting.ts';

const MenuMessage = UiSchema.TaggedEnum({
	Pressed: { isPressed: Schema.Boolean },
	RequestedOpen: {},
	RequestedClose: {},
	Chose: { value: Schema.String },
	ReturnedFocus: { value: Schema.String },
	TookSide: { side: OpenSide }
});

const Box = Html.ref('WholeMenuBox', 'div');
const Trigger = Html.ref('DropdownMenu.trigger', 'button');

const HINT = 'text-xs text-pretty text-muted-foreground';
const FOOT = 'text-xs text-pretty text-muted-foreground in-data-[side=top]:order-first';

const openWith = ({ holds, items }: typeof MenuProps.Type) => ({
	open: true,
	side: null,
	held: holds ? items : null
});

const placeOfIcon = <Msg>(h: Html.H<Msg>) =>
	Icon(h, ExternalLinkIcon, 'invisible ml-auto size-3.5');

export const WholeMenu = Html.component({
	name: 'WholeMenu',
	props: Schema.Struct({ ...MenuProps.fields, id: Schema.String, kept: Kept }),
	model: Schema.Struct({
		open: Schema.Boolean,
		side: OpenSide,
		held: Schema.NullOr(MenuProps.fields.items)
	}),
	message: MenuMessage,
	events: MenuEvents,
	restore: false
}).make({
	init: ($) => {
		const { id, kept } = $.props;
		const { opens, pressedBy } = kept;
		const closed = $.set({ open: false, side: null, held: null });
		if (!opens || pressedBy === null) return closed;
		return closed.run(
			PressAgain.make({ ref: Box, id, by: pressedBy }).pipe(
				Command.map((isPressed) => MenuMessage.Pressed({ isPressed }))
			)
		);
	},
	onPropsChange: ({ subject }, previous) =>
		subject === previous.subject ? undefined : MenuMessage.RequestedClose(),
	update: {
		Pressed: ($, { isPressed }) =>
			isPressed ? $.model : $.set(openWith($.props)).emit(MenuEvents.Opened()),
		RequestedOpen: ($) => $.set(openWith($.props)).emit(MenuEvents.Opened()),
		RequestedClose: ($) => $.evolve({ open: false }),
		Chose: ($, { value }) =>
			$.run(
				HtmlCommand.focus(Trigger, () => MenuMessage.ReturnedFocus({ value }), {
					preventScroll: true
				})
			),
		ReturnedFocus: ($, { value }) => $.emit(MenuEvents.Picked({ value })),
		TookSide: ($, { side }) => $.evolve({ side })
	},
	view: (h, { open, side, held }) => {
		const items = held ?? h.props.items;
		return Menu(h, {
			props: {
				open,
				items: items.map(({ value, label, note, closed }) => ({
					value,
					label,
					...((closed || note !== undefined) && { disabled: true })
				})),
				align: h.props.align ?? 'end',
				sideOffset: 4,
				...(side && { side, collisionAvoidance: { side: 'none', fallbackAxisSide: 'none' } })
			},
			onEmit: {
				RequestedOpen: () => MenuMessage.RequestedOpen(),
				RequestedClose: ({ reason }) =>
					reason === 'cancel-open' ? undefined : MenuMessage.RequestedClose(),
				Picked: ({ value }) =>
					items.some((item) => item.value === value && item.link)
						? undefined
						: MenuMessage.Chose({ value }),
				Highlighted: () => undefined,
				RequestedQuery: () => undefined,
				Settled: () => undefined
			},
			view: (menu) =>
				h.div
					.class('contents')
					.ref(Box)
					.onMount(TakeOver({ id: h.props.id, kept: h.props.kept }))
					.children(
						Button(h, {
							variant: h.props.variant,
							size: h.props.size,
							element: menu.trigger({ element: h.button.ref(Trigger).attr('id', h.props.id) })
						})
							.attr('aria-label', h.props.label)
							.children(...menuFace(h, h.props)),
						menu.positioner(h.div.class(MENU_POSITIONER)).children(
							menu
								.popup(
									h.div.class(
										cn(
											MENU_POPUP,
											'flex max-h-(--available-height) flex-col overflow-y-auto text-left'
										)
									)
								)
								.attr('data-slot', 'dropdown-menu-content')
								.forward((popup) =>
									open
										? popup.onMount(
												KeepSide({ trigger: h.props.id, side }).pipe(
													Mount.map((side) => MenuMessage.TookSide({ side }))
												)
											)
										: popup
								)
								.children(
									items.flatMap(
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
																	atFoot && [FOOT, items.length > 1 && 'w-0 min-w-full']
																)
															),
															value
														})
														.attr('data-variant', danger ? 'destructive' : 'default')
														.children(
															icon &&
																Icon(h, icon, cn('size-4', !danger && 'text-muted-foreground')),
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
		});
	}
});
