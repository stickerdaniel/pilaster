import * as Schema from 'effect/Schema';
import { Component, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import {
	AccountMenu,
	Avatar,
	ChevronRightIcon,
	cn,
	Destination,
	Icon
} from '#repo/components/internal';
import { AskedForRun, Bell, NoticesBell } from './bell.ts';
import { ShowWholeFocus } from './focus.ts';
import { Logo, LogoSource } from './logo.ts';
import {
	Changed,
	gapIn,
	heightIn,
	isLong,
	isOpen,
	MenuLink,
	MenuShape,
	RING,
	rowsOf
} from './menu-rows.ts';
import { popupFallback } from './pages/fallbacks.ts';
import { FOLDED_GROUPS, Kept } from './pages/person-store.ts';
import { IN_ROW, waitingIn, waitingMark } from './pages/waiting.ts';
import { ReadPulse } from './resource/panel-queries.ts';

const Account = Schema.Struct({
	name: Schema.String,
	detail: Schema.String,
	initials: Schema.String,
	signOut: Schema.String,
	links: Schema.Array(Schema.Struct({ title: Schema.String, ...Destination.fields }))
});

export const MenuProps = Schema.Struct({
	title: Schema.String,
	logo: Schema.UndefinedOr(LogoSource),
	home: Schema.String,
	links: Schema.Array(MenuLink),
	person: Schema.String,
	stored: Kept,
	keepsViews: Schema.Boolean,
	asks: Schema.UndefinedOr(ReadPulse.args),
	account: Account,
	bell: Schema.NullOr(Bell),
	footer: Schema.UndefinedOr(Schema.String)
});

const MenuMessage = UiSchema.TaggedEnum({
	Left: {},
	AskedForKeys: {},
	AskedForRun,
	...Changed,
	Named: { name: Schema.String },
	Unnamed: { name: Schema.String }
});
const MenuEvents = UiSchema.TaggedEnum({
	Left: {},
	AskedForKeys: {},
	AskedForRun,
	...Changed
});

const LongMenu = Component.lazy('LongMenu', () =>
	import('./pages/own-list.ts').then(({ LongMenu }) => LongMenu)
);

const ViewsRead = Component.lazy('ViewsRead', () =>
	import('./pages/saved-views.ts').then(({ ViewsRead }) => ViewsRead)
);

export const Menu = Html.component({
	name: 'Menu',
	props: Schema.Struct({
		...MenuProps.fields,
		shape: MenuShape
	}),
	model: Schema.Struct({ named: Schema.NullOr(Schema.String) }),
	message: MenuMessage,
	events: MenuEvents,
	restore: false
}).make({
	init: () => ({ named: null }),
	update: {
		Left: ($, left) => $.emit(left),
		AskedForKeys: ($, asked) => $.emit(asked),
		AskedForRun: ($, asked) => $.emit(asked),
		Chose: ($, chosen) => $.emit(chosen),
		Named: ($, { name }) => $.evolve({ named: () => name }),
		Unnamed: ($, { name }) => $.evolve({ named: (named) => (named === name ? null : named) })
	},
	view: (h, { named }) => {
		const { title, logo, home, links, person, stored, keepsViews, asks, bell, footer, shape } =
			h.props;
		const { name, detail, initials, signOut } = h.props.account;
		const isNarrow = shape === 'narrow';
		const isSheet = shape === 'sheet';
		const hasHome = !isNarrow || logo !== undefined;
		const { row } = rowsOf(h, { shape, named, to: MenuMessage });

		const folded = stored[FOLDED_GROUPS];
		const groups = Map.groupBy(links, ({ group }) => group);
		const groupOf = ([group, links]: readonly [string, readonly MenuLink[]], index: number) => {
			const isFolded = typeof folded === 'object' && folded[group] === true;
			const shown = isNarrow || !isFolded ? links : links.filter(isOpen);
			const hidden = links
				.filter((link) => !shown.includes(link))
				.reduce((sum, link) => sum + waitingIn(link), 0);
			return h.div
				.key(group)
				.class(cn(isNarrow && index > 0 && 'border-t pt-2'))
				.children(
					group !== '' &&
						!isNarrow &&
						h.button
							.class(
								cn(
									'flex w-full items-center gap-2 px-2 text-left text-xs font-medium text-sidebar-foreground/70 hover:text-sidebar-foreground',
									RING,
									heightIn(shape)
								)
							)
							.attrs({ type: 'button', 'aria-expanded': isFolded ? 'false' : 'true' })
							.on(
								'click',
								MenuMessage.Chose({ key: FOLDED_GROUPS, choice: { [group]: !isFolded } })
							)
							.children(
								h.span.class('min-w-0 flex-1 truncate').children(group),
								waitingMark(h, hidden, cn(IN_ROW, 'mr-0')),
								Icon(h, ChevronRightIcon, cn('size-3.5 shrink-0', !isFolded && 'rotate-90'))
							),
					shown.length > 0 &&
						h.ul
							.class(cn('flex flex-col', gapIn(shape)))
							.attr('aria-label', group || undefined)
							.children(shown.map(row))
				);
		};

		return h.div.class(cn('flex min-h-0 flex-1 flex-col', isNarrow ? 'w-8' : 'w-68')).children(
			(hasHome || bell) &&
				h.div.class(cn('flex', isNarrow ? 'my-2 flex-col gap-1' : 'm-2 items-center')).children(
					hasHome &&
						h.a
							.class(
								cn(
									'flex h-9 min-w-0 items-center gap-1.5 text-base font-semibold',
									RING,
									isNarrow ? 'justify-center' : 'flex-1',
									!isNarrow && (logo === undefined ? 'px-2' : 'px-1.5')
								)
							)
							.attr('href', home)
							.children(
								logo !== undefined && Logo(h, logo, 'size-5'),
								isNarrow ? h.span.class('sr-only').children(title) : title
							),
					bell &&
						NoticesBell(h, {
							key: 'bell',
							props: { ...bell, person, shape },
							onEmit: (event) => event
						})
				),
			h.nav
				.class(
					cn(
						'flex min-h-0 flex-1 scroll-p-1 flex-col gap-2 overflow-y-auto p-2 outline-hidden',
						isNarrow && '-mx-2 [scrollbar-width:none]'
					)
				)
				.attrs({ 'aria-label': 'Menu', tabindex: '-1' })
				.onMount(ShowWholeFocus())
				.children(
					isLong(links)
						? LongMenu(h, {
								key: 'own',
								props: { shape, links, person, stored, asks },
								onEmit: (event) => event,
								fallback: ({ _tag }) => popupFallback(h, 'The menu', _tag === 'Failure')
							})
						: [...groups].map(groupOf)
				),
			AccountMenu(h, {
				key: 'account',
				props: {
					side: isSheet ? 'top' : 'right',
					narrow: isNarrow,
					links: h.props.account.links,
					signOut
				},
				slots: {
					person: [
						h.span
							.class('contents')
							.attr('title', isNarrow ? name : undefined)
							.children(Avatar(h, { fallback: initials })),
						h.span
							.class(isNarrow ? 'sr-only' : 'grid min-w-0 flex-1 text-sm leading-tight')
							.children(
								h.span.class('truncate font-medium').attr('title', name).children(name),
								h.span.class('truncate text-xs text-muted-foreground').children(detail)
							)
					]
				},
				onEmit: (event) => event
			}),
			isSheet &&
				keepsViews &&
				ViewsRead(h, {
					key: 'views',
					props: { stored, asks: true, told: undefined },
					onEmit: (event) => event,
					fallback: () => h.el('template')
				}),
			footer &&
				!isNarrow &&
				h.p.class('px-2 pt-1.5 pb-1 text-xs text-pretty text-muted-foreground').children(footer)
		);
	}
});
