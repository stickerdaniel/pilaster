import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import { Command, Component, Mount, Renderer, Subscription, UiSchema, type View } from 'effect/ui';
import { Html, HtmlSubscription } from 'effect/ui/html';
import {
	Anchor,
	anchorNote,
	Autocomplete,
	Button,
	buttonClass,
	cn,
	Dialog,
	DialogContent,
	Drawer,
	DrawerContent,
	DrawerHandle,
	Icon,
	Kbd,
	SearchIcon,
	Skeleton,
	XIcon,
	type DialogParts
} from '#repo/components/internal';
import { SearchAgain, searchQueries } from '../resource/search-queries.ts';
import type { Desk } from './desk.ts';
import { entriesOf, isLong } from '../menu-rows.ts';
import { menuOf } from './menu.ts';
import type { Navigation } from './navigation.ts';
import { NOT_FOUND, type AnyRoutes } from './routes.ts';
import { recentIn } from './own-store.ts';
import { idIn } from '../session/person.ts';
import { Kept, keptBy } from './person-store.ts';
import { Here } from './search-here.ts';
import { modKey, SEARCH_FIELD } from './search-keys.ts';
import { searchRowsOf, type Group, type Row } from './search-rows.ts';
import { searchingOf } from './searching.ts';
import { allIn } from './view-store.ts';

const SearchMessage = UiSchema.TaggedEnum({
	ChangedPhone: { phone: Schema.Boolean },
	ReadRecent: { recent: Schema.Array(Schema.String) },
	Typed: { text: Schema.String },
	Picked: { id: Schema.String },
	PressedNewTab: {},
	Followed: {},
	RequestedClose: {},
	SettledClosed: {}
});
type SearchMessage = typeof SearchMessage.Type;
type H = Html.H<SearchMessage>;
type Contents = View.Children<SearchMessage, never>;
type Parts = Component.Headless.Parts<typeof Autocomplete>;

const SearchEvents = UiSchema.TaggedEnum({
	Asked: { resource: Schema.String, action: Schema.String },
	Closed: {},
	Settled: {}
});

const Field = Html.ref('SearchField', 'input');

const onMarked = (name: string, act: (link: HTMLAnchorElement) => void) =>
	Command.make(name, { args: { ref: Renderer.Ref } }, ({ ref }) =>
		Renderer.Refs.use((refs) => refs.lookup(ref)).pipe(
			Effect.map((field) => {
				if (Option.isNone(field) || !(field.value instanceof HTMLElement)) return;
				const id = field.value.getAttribute('aria-activedescendant') ?? '';
				const row = document.getElementById(id);
				const link = row?.ariaDisabled === 'true' ? null : row?.querySelector('a');
				if (link) act(link);
			})
		)
	);

const StartBehindText = Mount.make('StartBehindText', {}, (box: HTMLElement) =>
	Effect.sync(() => {
		const field = box.querySelector('input');
		field?.setSelectionRange(field.value.length, field.value.length);
		return Component.noop;
	})
);

const FollowMarked = onMarked('FollowMarked', (link) => link.click());
const OpenMarkedInTab = onMarked('OpenMarkedInTab', ({ href }) => {
	window.open(href, '_blank', 'noopener');
});

const PLACEHOLDER = 'Search records, pages and actions...';
const MUTED = 'text-muted-foreground';

const withFound = (h: H, text: string, found = ''): Contents => {
	const at = found === '' ? -1 : text.toLowerCase().indexOf(found.toLowerCase());
	if (at < 0) return [text];
	const end = at + found.length;
	return [
		text.slice(0, at),
		h.span.class('font-medium text-foreground').children(text.slice(at, end)),
		text.slice(end)
	];
};

const rowView = (h: H, parts: Parts, row: Row) => {
	const { id, title, lang, meta = '', found, badge, icon, goal, waits } = row;
	const shown = parts
		.item({ element: h.div, value: id })
		.key(id)
		.class(
			'group/row relative flex min-h-9 scroll-my-9 items-center gap-2.5 rounded-md px-2 py-1 inset-ring inset-ring-transparent select-none data-highlighted:bg-muted data-highlighted:inset-ring-border max-md:min-h-13 max-md:gap-3 max-md:py-1.5'
		);
	const lead = h.span
		.class(`flex w-6 shrink-0 justify-center ${MUTED} group-data-highlighted/row:text-foreground`)
		.children(Icon(h, icon, 'size-4'));
	if (waits)
		return shown.children(
			h.span.class('sr-only').children(title),
			Skeleton(h, { class: 'mx-0.5 size-5' }),
			Skeleton(h, { class: 'h-3.5 w-36' }),
			Skeleton(h, { class: 'h-3 w-48 max-md:hidden' })
		);
	if (goal._tag === 'Try')
		return shown.children(
			lead,
			h.span.class('min-w-0 flex-1').children(title, ' '),
			h.span
				.class(buttonClass({ variant: 'outline', size: 'sm', class: 'max-md:h-10' }))
				.children('Try again')
		);
	const name = 'truncate font-medium';
	return shown.children(
		lead,
		h.span
			.class('flex min-w-0 flex-1 items-baseline gap-2.5 max-md:flex-col max-md:gap-0')
			.children(
				h.span
					.class(
						cn(
							'flex max-w-full min-w-0 md:max-w-3/5 md:shrink-0',
							badge && 'max-md:max-w-[calc(100%-6rem)]'
						)
					)
					.attr('lang', lang)
					.children(
						goal._tag === 'Link'
							? Anchor(h, goal)
									.class(`${name} outline-hidden after:absolute after:inset-0`)
									.attr('tabindex', '-1')
									.on('click', ({ ctrl, meta, shift }) =>
										ctrl || meta || shift ? undefined : SearchMessage.Followed()
									)
									.children(title, anchorNote(h, goal))
							: h.span.class(name).children(title)
					),
				meta !== '' && ' ',
				meta !== '' &&
					h.span.class(`min-w-0 max-w-full truncate ${MUTED}`).children(withFound(h, meta, found))
			),
		badge && ' ',
		badge &&
			h.span
				.class('shrink-0 max-md:absolute max-md:top-1.5 max-md:right-2')
				.children(badge.kit.badge?.display(h, { value: badge.value as never }))
	);
};

const groupView = (h: H, parts: Parts, { id, title, context = '', rows }: Group) =>
	parts
		.group({ element: h.div, group: id })
		.key(id)
		.children(
			h.div
				.class('flex min-w-0 items-baseline gap-2 px-2 pt-2.5 pb-1 text-xs font-medium')
				.children(
					parts
						.groupLabel({ element: h.div, group: id })
						.class('shrink-0 text-foreground/70')
						.children(title),
					context !== '' && h.span.class(`truncate font-normal ${MUTED}`).children(context)
				),
			rows.map((row) => rowView(h, parts, row))
		);

const keysFor = (row: Row | undefined): ReadonlyArray<readonly [string, readonly string[]]> => {
	const close = ['Close', ['Esc']] as const;
	if (!row || row.isStale) return [close];
	const { goal, verb = goal._tag === 'Try' ? 'Try again' : 'Open' } = row;
	const newTab = ['New tab', [modKey(), '↵']] as const;
	return [[verb, ['↵']], ...(goal._tag === 'Link' ? [newTab] : []), close];
};

export const searchOf = (
	desks: ReadonlyMap<string, Desk>,
	routes: AnyRoutes,
	navigation: Navigation
) => {
	const entries = new Map([...desks].map(([name, { entry }]) => [name, entry]));
	const { queries, shown } = searchingOf(entries, routes);
	const resultsOf = searchRowsOf(desks, routes, navigation);
	const load = async (resource: string) => {
		const kit = desks.get(resource)?.pages().kit;
		await kit?.load(Object.keys(kit.resource.schema.fields).filter(kit.draws));
	};
	const linksFor = menuOf(navigation, desks);
	const searchableFor = (person: string) =>
		[...entries.values()]
			.filter(({ resource, mayOpen }) => resource.inSearch && mayOpen(person, 'list'))
			.map(({ seenBy }) => seenBy(person))
			.filter(({ search }) => search.length > 0);

	const SearchProps = Schema.Struct({
		open: Schema.Boolean,
		text: Schema.String,
		person: Schema.String,
		here: Schema.NullOr(Here),
		views: Kept,
		triggerId: Schema.NullOr(Schema.String)
	});

	return Html.component({
		name: 'Search',
		props: SearchProps,
		model: Schema.Struct({
			term: Schema.String,
			phone: Schema.NullOr(Schema.Boolean),
			recent: Schema.Array(Schema.String)
		}),
		message: SearchMessage,
		events: SearchEvents,
		queries,
		restore: false
	})
		.make({
			init: ({ props: { text } }) => ({ term: text, phone: null, recent: [] }),
			onPropsChange: ({ open, text }, previous) =>
				open && (text !== previous.text || !previous.open)
					? SearchMessage.Typed({ text })
					: undefined,
			update: {
				ChangedPhone: ($, { phone }) => $.evolve({ phone: () => phone }),
				ReadRecent: ($, { recent }) => $.evolve({ recent: () => recent }),
				Typed: ($, { text }) => $.evolve({ term: () => text }),
				Picked: ($, { id }) => {
					const { person, here, views } = $.props;
					const searching = shown($.model.term, $.queries);
					const { groups } = resultsOf({
						person,
						here,
						typed: $.model.term,
						searching,
						recent: $.model.recent,
						views: allIn(views)
					});
					const goal = groups.flatMap(({ rows }) => rows).find((row) => row.id === id)?.goal;
					if (goal?._tag === 'Link')
						return $.run(FollowMarked.make({ ref: Field }).pipe(Command.asNoop));
					if (goal?._tag === 'Try')
						return $.run(
							SearchAgain.make({ term: searching.term, only: goal.resource }).pipe(Command.asNoop)
						);
					return goal && here
						? $.emit(
								SearchEvents.Closed(),
								SearchEvents.Asked({ resource: here.resource, action: goal.action })
							)
						: $.model;
				},
				PressedNewTab: ($) => $.run(OpenMarkedInTab.make({ ref: Field }).pipe(Command.asNoop)),
				Followed: ($) => $.emit(SearchEvents.Closed()),
				RequestedClose: ($) => $.emit(SearchEvents.Closed()),
				SettledClosed: ($) => $.emit(SearchEvents.Settled())
			},
			subscriptions: ({ props: { open, person } }) => [
				open &&
					isLong(linksFor(NOT_FOUND, person)) &&
					Subscription.make('recent', person, () =>
						Stream.fromEffect(
							Effect.map(keptBy(idIn(person)), (kept) => {
								const known = new Set(entriesOf(linksFor(NOT_FOUND, person)));
								return SearchMessage.ReadRecent({
									recent: recentIn(kept, (entry) => known.has(entry))
								});
							})
						)
					),
				HtmlSubscription.onMediaQuery('(width < 48rem)', (phone) =>
					SearchMessage.ChangedPhone({ phone })
				),
				open &&
					HtmlSubscription.shortcuts([
						{
							key: 'Enter',
							mod: true,
							whileTyping: true,
							whileModal: true,
							message: SearchMessage.PressedNewTab()
						}
					])
			],
			view: (h, { term, phone, recent }) => {
				if (phone === null) return h.el('template');
				const { open, person, here, views, triggerId } = h.props;
				const { groups, status, hint } = resultsOf({
					person,
					here,
					typed: term,
					searching: shown(term, h.queries),
					recent,
					views: allIn(views)
				});
				const rows = groups.flatMap(({ rows }) => rows);
				const items = groups.flatMap((group) =>
					group.rows.map(({ id, isStale = false }) => ({
						value: id,
						label: id,
						group: group.id,
						disabled: isStale
					}))
				);
				const props = { open, triggerId };
				const onEmit = {
					RequestedOpen: () => undefined,
					RequestedClose: () => SearchMessage.RequestedClose(),
					Settled: ({ open }: { readonly open: boolean }) =>
						open ? undefined : SearchMessage.SettledClosed()
				};

				const contents = (dialog: Pick<DialogParts, 'title' | 'close' | 'initialFocus'>) =>
					Autocomplete(h, {
						key: 'search',
						props: {
							open: false,
							inline: true,
							mode: 'none',
							value: term,
							items,
							filteredItems: items,
							autoHighlight: 'always',
							keepHighlight: true
						},
						onEmit: {
							RequestedOpen: () => undefined,
							RequestedClose: () => undefined,
							Highlighted: () => undefined,
							Settled: () => undefined,
							Updated: ({ value, reason }) => {
								if (reason === 'item-press') return SearchMessage.Picked({ id: value });
								return reason === 'escape-key' ? undefined : SearchMessage.Typed({ text: value });
							}
						},
						view: (parts) => {
							const field = [
								Icon(h, SearchIcon, `size-4 shrink-0 ${MUTED}`),
								dialog
									.initialFocus(parts.input(h.input.ref(Field)))
									.class(
										'h-full min-w-0 flex-1 bg-transparent text-base outline-hidden placeholder:text-muted-foreground'
									)
									.id(SEARCH_FIELD)
									.attrs({
										'aria-label': 'Search',
										placeholder: PLACEHOLDER,
										enterkeyhint: 'go'
									}),
								term !== '' &&
									Button(h, {
										variant: 'ghost',
										size: 'icon-sm',
										class: `max-md:size-10 ${MUTED}`,
										onPress: SearchMessage.Typed({ text: '' })
									})
										.key('clear')
										.attrs({ 'aria-label': 'Clear', tabindex: '-1' })
										.on('mousedown', () => undefined, { preventDefault: 'always' })
										.children(Icon(h, XIcon))
							];
							const list = h.div
								.class(
									'min-h-0 flex-1 scroll-py-2 overflow-y-scroll overscroll-contain px-2 pb-2 outline-hidden'
								)
								.attr('tabindex', '-1')
								.children(
									hint &&
										h.div
											.class('flex flex-col items-center gap-1 px-4 pt-12 pb-6 text-center')
											.children(
												h.p.class('font-medium max-md:text-base').children(hint.title),
												h.p.class(`text-pretty ${MUTED}`).children(hint.text)
											),
									parts
										.list(h.div)
										.attr('aria-label', 'Results')
										.children(groups.map((group) => groupView(h, parts, group)))
								);
							const told = parts
								.status(h.div)
								.class(cn('truncate text-xs', MUTED, phone && 'px-4 pt-2 empty:hidden'))
								.children(status);
							const marked = rows.find(({ id }) => id === parts.highlighted);
							return h.div
								.class('flex min-h-0 flex-1 flex-col')
								.onMount(StartBehindText())
								.children(
									phone
										? [
												list,
												h.div.class('shrink-0 border-t').children(
													told,
													h.div.class('flex items-center gap-1 py-2 pr-2 pl-3').children(
														h.div
															.class(
																'flex h-11 min-w-0 flex-1 items-center gap-2.5 rounded-md border border-ring pr-0.5 pl-3 ring-3 ring-ring/50'
															)
															.children(field),
														Button(h, {
															variant: 'ghost',
															size: 'default',
															class: 'h-11 px-2',
															element: dialog.close(h.button)
														}).children('Close')
													)
												)
											]
										: [
												h.div
													.class('flex h-13 shrink-0 items-center gap-2.5 border-b pr-3 pl-5')
													.children(field),
												list,
												h.div
													.class(
														'flex h-10 shrink-0 items-center justify-between gap-4 border-t bg-muted/50 px-4'
													)
													.children(
														h.div
															.class(`flex shrink-0 items-center gap-4 text-xs ${MUTED}`)
															.attr('aria-hidden', 'true')
															.children(
																keysFor(marked).map(([name, keys]) =>
																	h.span
																		.key(name)
																		.class('flex items-center gap-1')
																		.children(
																			keys.map((key) => Kbd(h).key(key).children(key)),
																			h.span.class('ml-0.5').children(name)
																		)
																)
															),
														told
													)
											]
								);
						}
					});
				const title = (dialog: Pick<DialogParts, 'title'>) =>
					dialog.title(h.h2.class('sr-only')).children('Search');

				return phone
					? Drawer(h, {
							key: 'sheet',
							props: { ...props, virtualKeyboard: true },
							onEmit: { ...onEmit, Snapped: () => undefined },
							view: (drawer) =>
								DrawerContent(h, drawer, { class: 'h-full' }).children(
									DrawerHandle(h),
									title(drawer),
									contents(drawer)
								)
						})
					: Dialog(h, {
							key: 'dialog',
							props,
							onEmit,
							view: (dialog) =>
								DialogContent(h, dialog, {
									shape: 'dialog',
									class:
										'top-22 h-[min(40rem,calc(100dvh-7.5rem))] translate-y-0 sm:max-w-[min(40rem,calc(100%-2rem))]'
								}).children(title(dialog), contents(dialog))
						});
			}
		})
		.pipe(
			Component.provide({
				key: ({ person }: typeof SearchProps.Type) => person,
				layer: (person) => searchQueries(searchableFor(person), load)
			})
		);
};
