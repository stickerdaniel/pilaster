import * as Schema from 'effect/Schema';
import { UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { Menu } from 'effect/ui/kit';
import { Anchor, anchorLabel, Destination } from './anchor.ts';
import { MENU_ITEM, MENU_POPUP, MENU_POSITIONER, MENU_SEPARATOR } from './shadcn/dropdown-menu.ts';
import { ChevronsUpDownIcon, Icon } from './shadcn/icon.ts';
import { cn } from './shadcn/utils.ts';

const AccountMessage = UiSchema.TaggedEnum({
	RequestedOpen: {},
	RequestedClose: {},
	Chose: { value: Schema.String }
});
const AccountEvents = UiSchema.TaggedEnum({ Left: {}, AskedForKeys: {} });

const [KEYS, SIGN_OUT] = ['keys', 'sign out'];

export const AccountMenu = Html.component({
	name: 'AccountMenu',
	props: Schema.Struct({
		side: Schema.Literals(['right', 'top']),
		narrow: Schema.Boolean,
		links: Schema.Array(Schema.Struct({ title: Schema.String, ...Destination.fields })),
		signOut: Schema.String
	}),
	model: Schema.Struct({ open: Schema.Boolean }),
	message: AccountMessage,
	events: AccountEvents,
	slots: ['person'],
	restore: false
}).make({
	init: () => ({ open: false }),
	update: {
		RequestedOpen: ($) => $.evolve({ open: true }),
		RequestedClose: ($) => $.evolve({ open: false }),
		Chose: ($, { value }) =>
			value === KEYS
				? $.emit(AccountEvents.Left(), AccountEvents.AskedForKeys())
				: $.emit(AccountEvents.Left())
	},
	view: (h, { open }) => {
		const { side, narrow, links, signOut } = h.props;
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
				h.div.class('contents').children(
					menu
						.trigger({ element: h.button })
						.class(
							cn(
								'flex h-12 w-full items-center gap-2 rounded-md text-left outline-hidden hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-sidebar-ring aria-expanded:bg-sidebar-accent',
								!narrow && 'p-2'
							)
						)
						.children(
							h.slots.person,
							!narrow && Icon(h, ChevronsUpDownIcon, 'size-4 shrink-0 text-muted-foreground')
						),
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
