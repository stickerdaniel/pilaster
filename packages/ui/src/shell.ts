import * as Effect from 'effect/Effect';
import * as KeyValueStore from 'effect/persistence/KeyValueStore';
import * as Schema from 'effect/Schema';
import { Command, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import {
	Button,
	ChevronRightIcon,
	cn,
	Icon,
	PanelLeftIcon,
	SCROLL_RING,
	ScrollStop,
	Sheet,
	SheetContent,
	UNFOLDED
} from '#repo/components/internal';
import { AskedForRun, unreadText } from './bell.ts';
import { Changed, type MenuShape } from './menu-rows.ts';
import { Menu, MenuProps } from './menu.ts';

const Crumb = Schema.Struct({
	label: Schema.String,
	href: Schema.NullOr(Schema.String),
	lang: Schema.optionalKey(Schema.UndefinedOr(Schema.String)),
	far: Schema.optionalKey(Schema.Boolean)
});

const ShellMessage = UiSchema.TaggedEnum({
	ToggledSidebar: {},
	RequestedOpenSheet: {},
	RequestedCloseSheet: {},
	AskedForKeys: {},
	AskedForRun,
	...Changed
});

const ShellEvents = UiSchema.TaggedEnum({
	AskedForKeys: {},
	AskedForRun,
	...Changed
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
		menu: MenuProps,
		root: Schema.String,
		parents: Schema.Array(Crumb),
		page: Schema.String,
		lang: Schema.UndefinedOr(Schema.String),
		slow: Schema.Boolean,
		covered: Schema.Boolean,
		sidebar: Schema.Boolean
	}),
	model: Schema.Struct({ sidebar: Schema.Boolean, sheet: Schema.Boolean }),
	message: ShellMessage,
	events: ShellEvents,
	slots: ['tools', 'content', 'panel']
}).make({
	init: ({ props }) => ({ sidebar: props.sidebar, sheet: false }),
	update: {
		ToggledSidebar: ($) => {
			const open = !$.model.sidebar;
			return $.evolve({ sidebar: () => open }).run(KeepSidebar.make({ open }).pipe(Command.asNoop));
		},
		RequestedOpenSheet: ($) => $.evolve({ sheet: true }),
		RequestedCloseSheet: ($) => $.evolve({ sheet: false }),
		AskedForKeys: ($, asked) => $.emit(asked),
		AskedForRun: ($, asked) => $.emit(asked),
		Chose: ($, chosen) => $.emit(chosen)
	},
	view: (h, { sidebar, sheet }) => {
		const unread = h.props.menu.bell?.unread ?? 0;
		const menu = (shape: MenuShape) =>
			Menu(h, {
				key: shape === 'sheet' ? 'sheet' : 'sidebar',
				props: { ...h.props.menu, shape },
				onEmit: (event) => (event._tag === 'Left' ? ShellMessage.RequestedCloseSheet() : event)
			});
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
									'hidden shrink-0 flex-col overflow-hidden p-2 motion-safe:transition-[width] motion-safe:duration-200 md:flex',
									sidebar ? 'w-72' : 'w-12'
								)
							)
							.id('sidebar')
							.children(menu(sidebar ? 'wide' : 'narrow')),
						SheetContent(h, parts, {
							side: 'left',
							class:
								'gap-0 bg-sidebar p-2 text-sidebar-foreground outline-hidden data-[side=left]:w-72 md:hidden',
							children: () => [menu('sheet')]
						}).attr('aria-label', 'Sidebar'),
						h.main
							.class(
								'relative flex min-w-0 flex-1 flex-col bg-background text-foreground md:m-2 md:ml-0 md:overflow-hidden md:rounded-xl md:shadow-sm'
							)
							.children(
								h.header
									.class('flex h-16 shrink-0 items-center gap-2 border-b bg-sidebar/30 px-4')
									.children(
										Button(h, {
											variant: 'ghost',
											size: 'icon-sm',
											class: `-ml-1 hidden md:inline-flex ${WIDE_TAP} ${UNFOLDED.ghost}`,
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
											.attr(
												'aria-label',
												unread > 0 ? `Open sidebar, notices: ${unreadText(unread)}` : 'Open sidebar'
											)
											.children(
												Icon(h, PanelLeftIcon),
												unread > 0 &&
													h.span
														.class(
															'absolute top-1 right-1 size-2 rounded-full bg-primary ring-2 ring-background'
														)
														.attr('aria-hidden', 'true')
											),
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
											SCROLL_RING,
											h.props.covered && 'invisible'
										)
									)
									.attrs({
										'data-slot': 'content',
										'data-scroll': 'content',
										inert: h.props.covered ? '' : undefined
									})
									.onMount(ScrollStop({ name: h.props.page }))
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
