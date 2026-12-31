import * as Schema from 'effect/Schema';
import { Command, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { Menu } from 'effect/ui/kit';
import { AccountEvents, accountMark, AccountProps, accountTrigger } from './account-menu.ts';
import { Anchor, anchorLabel } from './anchor.ts';
import { MENU_ITEM, MENU_POPUP, MENU_POSITIONER, MENU_SEPARATOR } from './shadcn/menu-classes.ts';
import { PressAgain, TakeOver } from './shadcn/take-over.ts';
import { cn } from './shadcn/utils.ts';
import { Kept } from './shadcn/waiting.ts';

const AccountMessage = UiSchema.TaggedEnum({
	Pressed: { isPressed: Schema.Boolean },
	RequestedOpen: {},
	RequestedClose: {},
	Chose: { value: Schema.String }
});

const [KEYS, SIGN_OUT] = ['keys', 'sign out'];

const Box = Html.ref('WholeAccountMenuBox', 'div');

export const WholeAccountMenu = Html.component({
	name: 'WholeAccountMenu',
	props: Schema.Struct({ ...AccountProps.fields, id: Schema.String, kept: Kept }),
	model: Schema.Struct({ open: Schema.Boolean }),
	message: AccountMessage,
	events: AccountEvents,
	slots: ['person'],
	restore: false
}).make({
	init: ($) => {
		const { id, kept } = $.props;
		const { opens, pressedBy } = kept;
		if (!opens || pressedBy === null) return $.set({ open: false });
		return $.set({ open: false }).run(
			PressAgain.make({ ref: Box, id, by: pressedBy }).pipe(
				Command.map((isPressed) => AccountMessage.Pressed({ isPressed }))
			)
		);
	},
	update: {
		Pressed: ($, { isPressed }) => (isPressed ? $.model : $.evolve({ open: true })),
		RequestedOpen: ($) => $.evolve({ open: true }),
		RequestedClose: ($) => $.evolve({ open: false }),
		Chose: ($, { value }) =>
			value === KEYS
				? $.emit(AccountEvents.Left(), AccountEvents.AskedForKeys())
				: $.emit(AccountEvents.Left())
	},
	view: (h, { open }) => {
		const { id, kept, side, narrow, links, signOut } = h.props;
		const item = cn(MENU_ITEM, side === 'top' && 'min-h-10');
		return Menu(h, {
			props: {
				open,
				items: [
					...links.map(({ title }) => ({ value: `link ${title}`, label: title })),
					{ value: KEYS, label: 'Keys' },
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
						menu.positioner(h.div.class(MENU_POSITIONER)).children(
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
