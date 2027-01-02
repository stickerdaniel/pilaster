import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import * as SubscriptionRef from 'effect/SubscriptionRef';
import { Command, Subscription, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { Menu } from 'effect/ui/kit';
import { AccountEvents, accountMark, AccountProps, accountTrigger } from './account-menu.ts';
import { Anchor, anchorLabel } from './anchor.ts';
import { CheckIcon, Icon } from './shadcn/icon.ts';
import {
	MENU_ITEM,
	MENU_HEADING,
	MENU_POPUP,
	MENU_POSITIONER,
	MENU_RADIO_ITEM,
	MENU_RADIO_MARK,
	MENU_SEPARATOR
} from './menu-classes.ts';
import { PressAgain, TakeOver } from './shadcn/take-over.ts';
import { cn } from './shadcn/utils.ts';
import { Kept } from './shadcn/waiting.ts';
import { ChooseTheme, isTheme, Theme, Themes } from './theme.ts';

const AccountMessage = UiSchema.TaggedEnum({
	Pressed: { isPressed: Schema.Boolean },
	RequestedOpen: {},
	RequestedClose: {},
	Chose: { value: Schema.String },
	Wore: { theme: Theme }
});

const [KEYS, SIGN_OUT, THEME] = ['keys', 'sign out', 'theme'];
const THEME_NAMES: Record<Theme, string> = { light: 'Light', dark: 'Dark', system: 'System' };

const Box = Html.ref('WholeAccountMenuBox', 'div');

export const WholeAccountMenu = Html.component({
	name: 'WholeAccountMenu',
	props: Schema.Struct({ ...AccountProps.fields, id: Schema.String, kept: Kept }),
	model: Schema.Struct({ open: Schema.Boolean, theme: Schema.NullOr(Theme) }),
	message: AccountMessage,
	events: AccountEvents,
	slots: ['person'],
	restore: false
}).make({
	init: ($) => {
		const { id, kept } = $.props;
		const { opens, pressedBy } = kept;
		const closed = { open: false, theme: null };
		if (!opens || pressedBy === null) return $.set(closed);
		return $.set(closed).run(
			PressAgain.make({ ref: Box, id, by: pressedBy }).pipe(
				Command.map((isPressed) => AccountMessage.Pressed({ isPressed }))
			)
		);
	},
	update: {
		Pressed: ($, { isPressed }) => (isPressed ? $.model : $.evolve({ open: true })),
		RequestedOpen: ($) => $.evolve({ open: true }),
		RequestedClose: ($) => $.evolve({ open: false }),
		Chose: ($, { value }) => {
			if (isTheme(value)) return $.run(ChooseTheme.make({ theme: value }).pipe(Command.asNoop));
			return value === KEYS
				? $.emit(AccountEvents.Left(), AccountEvents.AskedForKeys())
				: $.emit(AccountEvents.Left());
		},
		Wore: ($, { theme }) => $.evolve({ theme: () => theme })
	},
	subscriptions: () => [
		Subscription.make('theme', [], () =>
			Stream.unwrap(
				Effect.map(Themes, ({ chosen }) =>
					Stream.map(SubscriptionRef.changes(chosen), (theme) => AccountMessage.Wore({ theme }))
				)
			)
		)
	],
	view: (h, { open, theme }) => {
		const { id, kept, side, narrow, links, signOut } = h.props;
		const height = side === 'top' && 'min-h-10';
		const item = cn(MENU_ITEM, 'whitespace-nowrap', height);
		return Menu(h, {
			props: {
				open,
				items: [
					...links.map(({ title }) => ({ value: `link ${title}`, label: title })),
					{ value: KEYS, label: 'Keys' },
					...Theme.literals.map((each) => ({
						value: each,
						label: THEME_NAMES[each],
						group: THEME,
						checked: each === theme
					})),
					{ value: SIGN_OUT, label: 'Sign out' }
				],
				side,
				align: 'end',
				sideOffset: 4
			},
			onEmit: {
				RequestedOpen: () => AccountMessage.RequestedOpen(),
				RequestedClose: () => AccountMessage.RequestedClose(),
				Picked: ({ value }) => AccountMessage.Chose({ value }),
				Highlighted: () => undefined,
				RequestedQuery: () => undefined,
				Settled: () => undefined
			},
			view: (menu) =>
				h.div
					.class('contents')
					.ref(Box)
					.onMount(TakeOver({ id, kept }))
					.children(
						menu
							.trigger({ element: h.button.attr('id', id) })
							.class(accountTrigger(narrow))
							.children(h.slots.person, accountMark(h, narrow)),
						menu
							.positioner(h.div.class(MENU_POSITIONER))
							.attr('data-slot', 'dropdown-menu-positioner')
							.children(
								menu
									.popup(
										h.div.class(
											cn(MENU_POPUP, side === 'top' ? 'w-(--anchor-width)' : 'max-w-80 min-w-56')
										)
									)
									.attr('data-slot', 'dropdown-menu-content')
									.children(
										links.map((link) =>
											menu
												.linkItem({
													element: Anchor(h, link).class(item),
													value: `link ${link.title}`,
													closeOnClick: true
												})
												.children(anchorLabel(h, link.title, link))
										),
										menu.item({ element: h.div.class(item), value: KEYS }).children('Keys'),
										menu.separator(h.div.class(MENU_SEPARATOR)),
										menu.group({ element: h.div, group: THEME }).children(
											menu
												.groupLabel({
													element: h.div.class(MENU_HEADING),
													group: THEME
												})
												.children('Theme'),
											Theme.literals.map((each) =>
												menu
													.radioItem({
														element: h.div.class(cn(MENU_RADIO_ITEM, height)),
														value: each
													})
													.children(
														THEME_NAMES[each],
														menu
															.radioItemIndicator({
																element: h.span.class(MENU_RADIO_MARK),
																value: each
															})
															?.children(Icon(h, CheckIcon))
													)
											)
										),
										menu.separator(h.div.class(MENU_SEPARATOR)),
										menu
											.linkItem({
												element: h.a.attr('href', signOut).class(item),
												value: SIGN_OUT,
												closeOnClick: true
											})
											.children('Sign out')
									)
							)
					)
		});
	}
});
