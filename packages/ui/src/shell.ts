import * as Effect from 'effect/Effect';
import * as KeyValueStore from 'effect/persistence/KeyValueStore';
import * as Schema from 'effect/Schema';
import { Command, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import {
	AccountMenu,
	Avatar,
	Button,
	ChevronRightIcon,
	cn,
	Destination,
	Icon,
	LogOutIcon,
	PanelLeftIcon,
	ServerCogIcon,
	Sheet,
	SheetContent
} from '#repo/components/internal';

const IconShapes = Schema.Array(
	Schema.Tuple([Schema.String, Schema.Record(Schema.String, Schema.String)])
);
const Way = { label: Schema.String, href: Schema.String, active: Schema.Boolean };
const Link = Schema.Struct({
	...Way,
	icon: IconShapes,
	group: Schema.String,
	lenses: Schema.optionalKey(Schema.Array(Schema.Struct(Way)))
});
type Link = typeof Link.Type;
const Account = Schema.Struct({
	name: Schema.String,
	detail: Schema.String,
	initials: Schema.String,
	signOut: Schema.String,
	links: Schema.Array(Schema.Struct({ title: Schema.String, ...Destination.fields }))
});
const Crumb = Schema.Struct({
	label: Schema.String,
	href: Schema.NullOr(Schema.String),
	lang: Schema.optionalKey(Schema.UndefinedOr(Schema.String)),
	far: Schema.optionalKey(Schema.Boolean)
});

const ShellMessage = UiSchema.TaggedEnum({
	ToggledSidebar: {},
	RequestedOpenSheet: {},
	RequestedCloseSheet: {}
});

const WIDE_TAP = 'relative pointer-coarse:after:absolute pointer-coarse:after:-inset-1.75';
const SIDEBAR = 'sidebar';
const COLLAPSED = 'collapsed';

export const keptSidebar = Effect.gen(function* () {
	const store = yield* KeyValueStore.KeyValueStore;
	return (yield* store.get(SIDEBAR)) !== COLLAPSED;
}).pipe(Effect.orElseSucceed(() => true));

export class KeepSidebar extends Command.Service<KeepSidebar>()('ui/KeepSidebar', {
	args: { open: Schema.Boolean }
}) {
	static readonly layer = this.toLayer(
		Effect.map(
			KeyValueStore.KeyValueStore,
			(store) =>
				({ open }) =>
					Effect.ignore(open ? store.remove(SIDEBAR) : store.set(SIDEBAR, COLLAPSED))
		)
	);
}

export const Shell = Html.component({
	name: 'Shell',
	props: Schema.Struct({
		title: Schema.String,
		home: Schema.String,
		root: Schema.String,
		parents: Schema.Array(Crumb),
		page: Schema.String,
		lang: Schema.UndefinedOr(Schema.String),
		slow: Schema.Boolean,
		covered: Schema.Boolean,
		sidebar: Schema.Boolean,
		links: Schema.Array(Link),
		account: Account,
		footer: Schema.UndefinedOr(Schema.String)
	}),
	model: Schema.Struct({ sidebar: Schema.Boolean, sheet: Schema.Boolean }),
	message: ShellMessage,
	slots: ['tools', 'content', 'panel']
}).make({
	init: ({ props }) => ({ sidebar: props.sidebar, sheet: false }),
	update: {
		ToggledSidebar: ($) => {
			const open = !$.model.sidebar;
			return $.evolve({ sidebar: () => open }).run(KeepSidebar.make({ open }).pipe(Command.asNoop));
		},
		RequestedOpenSheet: ($) => $.evolve({ sheet: true }),
		RequestedCloseSheet: ($) => $.evolve({ sheet: false })
	},
	view: (h, { sidebar, sheet }) => {
		const way = ({ label, href, active }: Omit<Link, 'icon' | 'group'>, icon?: Link['icon']) =>
			h.a
				.class(
					'flex h-8 items-center gap-2 rounded-md p-2 text-sm outline-hidden hover:bg-sidebar-accent/65 focus-visible:ring-2 focus-visible:ring-sidebar-ring aria-[current=page]:bg-sidebar-accent aria-[current=page]:font-medium aria-[current=page]:text-sidebar-accent-foreground'
				)
				.attrs({ href, 'aria-current': active ? 'page' : undefined })
				.on('click', ShellMessage.RequestedCloseSheet())
				.children(
					icon && Icon(h, icon, 'size-4 shrink-0'),
					h.span.class('min-w-0 truncate').children(label)
				);
		const entry = ({ icon, lenses = [], ...link }: Link) =>
			h.li.key(link.href).children(
				way(link, icon),
				lenses.length > 0 &&
					h.ul
						.class('mt-1 mr-3.5 ml-3.75 flex flex-col gap-1 border-l px-2.5 py-0.5')
						.attr('aria-label', `Lenses of ${link.label}`)
						.children(lenses.map((lens) => h.li.key(lens.href).children(way(lens))))
			);
		const groups = Map.groupBy(h.props.links, ({ group }) => group);
		const { name, detail, initials, signOut, links } = h.props.account;
		const person = () => [
			Avatar(h, { fallback: initials }),
			h.span
				.class('grid min-w-0 flex-1 text-sm leading-tight')
				.children(
					h.span.class('truncate font-medium').attr('title', name).children(name),
					h.span.class('truncate text-xs text-muted-foreground').children(detail)
				)
		];
		const menu = (side: 'right' | 'top') => () => [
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
					[...groups].map(([group, links]) =>
						h.div.key(group).children(
							group !== '' &&
								h.p
									.class('px-2 pt-2 pb-1.5 text-xs font-medium text-sidebar-foreground/70')
									.children(group),
							h.ul
								.class('flex flex-col gap-1')
								.attr('aria-label', group === '' ? undefined : group)
								.children(links.map(entry))
						)
					)
				),
			links.length > 0
				? AccountMenu(h, {
						props: { side, links, signOut },
						slots: { person: person() },
						onEmit: { Left: () => ShellMessage.RequestedCloseSheet() }
					})
				: h.div.class('flex items-center gap-2 p-2').children(
						person(),
						h.a
							.class(
								'flex size-8 shrink-0 items-center justify-center rounded-md outline-hidden hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-sidebar-ring'
							)
							.attrs({ href: signOut, 'aria-label': 'Sign out', title: 'Sign out' })
							.on('click', ShellMessage.RequestedCloseSheet())
							.children(Icon(h, LogOutIcon, 'size-4'))
					),
			h.props.footer &&
				h.p
					.class('px-2 pt-1.5 pb-1 text-xs text-pretty text-muted-foreground')
					.children(h.props.footer)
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
							.children(menu('right')()),
						SheetContent(h, parts, {
							class: 'w-72 bg-sidebar p-2 text-sidebar-foreground md:hidden',
							children: menu('top')
						}).attr('aria-label', 'Sidebar'),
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
											class: `-ml-1 hidden md:inline-flex ${WIDE_TAP}`,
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
											class: `-ml-1 md:hidden ${WIDE_TAP}`,
											element: parts.trigger(h.button)
										})
											.attr('aria-label', 'Open sidebar')
											.children(Icon(h, PanelLeftIcon)),
										h.span.class('mr-2 h-4 w-px shrink-0 bg-border'),
										h.nav
											.class('min-w-0')
											.attr('aria-label', 'Breadcrumb')
											.children(
												h.ol
													.class(
														'flex min-w-0 items-center gap-1.5 text-muted-foreground sm:gap-2.5'
													)
													.children(
														h.li.class('hidden md:block').children(h.props.root),
														h.li
															.class('hidden md:block')
															.attr('aria-hidden', 'true')
															.children(Icon(h, ChevronRightIcon, 'size-3.5')),
														h.props.parents.flatMap(({ label, href, lang, far = false }, index) => [
															h.li
																.key(label)
																.class(
																	cn(index === 0 ? 'shrink-0' : 'truncate', far && 'max-md:hidden')
																)
																.attr('lang', lang)
																.children(
																	href === null
																		? label
																		: h.a
																				.class(
																					'rounded-sm outline-hidden transition-colors hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50'
																				)
																				.attr('href', href)
																				.children(label)
																),
															h.li
																.key(`${label} separator`)
																.class(cn('shrink-0', far && 'max-md:hidden'))
																.attr('aria-hidden', 'true')
																.children(Icon(h, ChevronRightIcon, 'size-3.5'))
														]),
														h.li
															.class(
																cn(
																	'text-foreground',
																	h.props.parents.length > 1 ? 'shrink-0' : 'truncate'
																)
															)
															.attrs({ 'aria-current': 'page', lang: h.props.lang })
															.children(h.props.page)
													)
											),
										h.div
											.class('ml-auto flex shrink-0 items-center gap-2 pl-2')
											.children(h.slots.tools)
									),
								h.div
									.class(
										cn(
											'relative min-h-0 flex-1 overflow-y-scroll select-text',
											h.props.covered && 'invisible'
										)
									)
									.attrs({
										'data-slot': 'content',
										'data-scroll': 'content',
										inert: h.props.covered ? '' : undefined
									})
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
