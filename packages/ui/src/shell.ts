import * as Schema from 'effect/Schema';
import { UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { Avatar } from './shadcn/avatar.ts';
import { Button } from './shadcn/button.ts';
import {
	CalendarDaysIcon,
	ChevronRightIcon,
	Icon,
	LogOutIcon,
	PanelLeftIcon,
	ServerCogIcon
} from './shadcn/icon.ts';
import { Sheet, SheetContent } from './shadcn/sheet.ts';
import { cn } from './shadcn/utils.ts';

const Link = Schema.Struct({ label: Schema.String, href: Schema.String, active: Schema.Boolean });
const Account = Schema.Struct({
	name: Schema.String,
	detail: Schema.String,
	initials: Schema.String,
	signOut: Schema.String
});
const Crumb = Schema.Struct({ label: Schema.String, href: Schema.String });

const ShellMessage = UiSchema.TaggedEnum({
	ToggledSidebar: {},
	RequestedOpenSheet: {},
	RequestedCloseSheet: {}
});

export const Shell = Html.component({
	name: 'Shell',
	props: Schema.Struct({
		title: Schema.String,
		home: Schema.String,
		root: Schema.String,
		parents: Schema.Array(Crumb),
		page: Schema.String,
		slow: Schema.Boolean,
		links: Schema.Array(Link),
		account: Account
	}),
	model: Schema.Struct({ sidebar: Schema.Boolean, sheet: Schema.Boolean }),
	message: ShellMessage,
	slots: ['content', 'panel'],
	restore: ({ sidebar }) => ({ sidebar, sheet: false })
}).make({
	init: () => ({ sidebar: true, sheet: false }),
	update: {
		ToggledSidebar: ($) => $.evolve({ sidebar: (open) => !open }),
		RequestedOpenSheet: ($) => $.evolve({ sheet: true }),
		RequestedCloseSheet: ($) => $.evolve({ sheet: false })
	},
	view: (h, { sidebar, sheet }) => {
		const menu = () => [
			h.a
				.class(
					'm-2 flex h-9 items-center gap-2 rounded-md px-1.75 text-base font-semibold outline-hidden focus-visible:ring-2 focus-visible:ring-sidebar-ring'
				)
				.attr('href', h.props.home)
				.children(Icon(h, ServerCogIcon, 'size-5'), h.props.title),
			h.nav
				.class('flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-2')
				.attr('aria-label', 'Menu')
				.children(
					h.ul.class('flex flex-col gap-1').children(
						h.props.links.map(({ label, href, active }) =>
							h.li.key(href).children(
								h.a
									.class(
										'flex h-8 items-center gap-2 rounded-md p-2 text-sm outline-hidden hover:bg-sidebar-accent/65 focus-visible:ring-2 focus-visible:ring-sidebar-ring aria-[current=page]:bg-sidebar-accent aria-[current=page]:font-medium aria-[current=page]:text-sidebar-accent-foreground'
									)
									.attrs({ href, 'aria-current': active ? 'page' : undefined })
									.on('click', ShellMessage.RequestedCloseSheet())
									.children(
										Icon(h, CalendarDaysIcon, 'size-4 shrink-0'),
										h.span.class('min-w-0 truncate').children(label)
									)
							)
						)
					)
				),
			h.div.class('flex items-center gap-2 p-2').children(
				Avatar(h, { fallback: h.props.account.initials }),
				h.div
					.class('grid min-w-0 flex-1 text-sm leading-tight')
					.children(
						h.span
							.class('truncate font-medium')
							.attr('title', h.props.account.name)
							.children(h.props.account.name),
						h.span.class('truncate text-xs text-muted-foreground').children(h.props.account.detail)
					),
				h.a
					.class(
						'flex size-8 shrink-0 items-center justify-center rounded-md outline-hidden hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-sidebar-ring'
					)
					.attrs({ href: h.props.account.signOut, 'aria-label': 'Sign out', title: 'Sign out' })
					.on('click', ShellMessage.RequestedCloseSheet())
					.children(Icon(h, LogOutIcon, 'size-4'))
			)
		];
		return Sheet(h, {
			props: { open: sheet },
			onEmit: {
				RequestedOpen: () => ShellMessage.RequestedOpenSheet(),
				RequestedClose: () => ShellMessage.RequestedCloseSheet(),
				Settled: () => undefined
			},
			view: (parts) =>
				h.div
					.class('flex h-svh w-full overflow-hidden bg-sidebar text-sm text-sidebar-foreground')
					.children(
						h.aside
							.class(
								cn(
									'hidden w-72 shrink-0 flex-col p-2 motion-safe:transition-[margin] motion-safe:duration-200 md:flex',
									!sidebar && '-ml-72'
								)
							)
							.attrs({ id: 'sidebar', inert: sidebar ? undefined : '' })
							.children(menu()),
						SheetContent(h, parts, {
							class: 'w-72 bg-sidebar p-2 text-sidebar-foreground md:hidden'
						})
							.attr('aria-label', 'Sidebar')
							.children(menu()),
						h.main
							.class(
								cn(
									'relative flex min-w-0 flex-1 flex-col bg-background text-foreground md:overflow-hidden',
									sidebar && 'md:m-2 md:ml-0 md:rounded-xl md:shadow-sm'
								)
							)
							.children(
								h.header
									.class('flex h-16 shrink-0 items-center gap-2 border-b bg-sidebar/30 px-4')
									.children(
										Button(h, {
											variant: 'ghost',
											size: 'icon-sm',
											class: '-ml-1 hidden md:inline-flex',
											onPress: ShellMessage.ToggledSidebar()
										})
											.attrs({
												'aria-label': 'Toggle sidebar',
												'aria-controls': 'sidebar',
												'aria-expanded': sidebar ? 'true' : 'false'
											})
											.children(Icon(h, PanelLeftIcon)),
										Button(h, {
											variant: 'ghost',
											size: 'icon-sm',
											class: '-ml-1 md:hidden',
											element: parts.trigger(h.button)
										})
											.attr('aria-label', 'Open sidebar')
											.children(Icon(h, PanelLeftIcon)),
										h.span.class('mr-2 h-4 w-px shrink-0 bg-border'),
										h.nav.attr('aria-label', 'Breadcrumb').children(
											h.ol
												.class('flex min-w-0 items-center gap-1.5 text-muted-foreground sm:gap-2.5')
												.children(
													h.li.class('hidden md:block').children(h.props.root),
													h.li
														.class('hidden md:block')
														.attr('aria-hidden', 'true')
														.children(Icon(h, ChevronRightIcon, 'size-3.5')),
													h.props.parents.flatMap(({ label, href }) => [
														h.li
															.key(href)
															.children(
																h.a
																	.class(
																		'rounded-sm outline-hidden transition-colors hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50'
																	)
																	.attr('href', href)
																	.children(label)
															),
														h.li
															.key(`${href} separator`)
															.attr('aria-hidden', 'true')
															.children(Icon(h, ChevronRightIcon, 'size-3.5'))
													]),
													h.li
														.class('truncate text-foreground')
														.attr('aria-current', 'page')
														.children(h.props.page)
												)
										)
									),
								h.div
									.class('min-h-0 flex-1 overflow-y-auto scrollbar-stable select-text')
									.attrs({ 'data-slot': 'content', 'data-scroll': 'content' })
									.children(h.slots.content),
								h.slots.panel,
								h.props.slow &&
									h.div
										.class(
											'page-progress pointer-events-none absolute inset-x-0 top-0 z-50 h-0.5 bg-primary'
										)
										.attrs({ role: 'progressbar', 'aria-label': 'Loading page' })
							)
					)
		});
	}
});
