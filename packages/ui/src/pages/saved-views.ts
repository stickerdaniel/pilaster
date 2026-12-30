import type { View } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import { Button, CircleAlertIcon, Icon, LockIcon, UndoIcon } from '#repo/components/internal';
import {
	askedIn,
	listingOf,
	SAVED_VIEW,
	type AnyResource,
	type ListAddress,
	type SavedView
} from '#repo/core/internal';
import { entriesOf } from '../filters/filter-bar.ts';
import { entryWords, membersOf, type Names } from '../filters/filter-words.ts';
import type { MenuLink } from '../menu-rows.ts';
import type { Entry, Kit } from './kit.ts';
import type { Columns, Kept } from './person-store.ts';
import { spotOf, type AnyRoutes, type RouteValue } from './routes.ts';
import {
	addressOf,
	byName,
	hrefOf,
	isOn,
	isSameFilter,
	listed,
	orderIn,
	partsOf,
	viewsIn,
	type Content
} from './view-store.ts';

export { ViewBar } from './view-bar.ts';
export { ViewsKept, ViewsRead } from './view-keeper.ts';

type Shown = typeof Columns.Type;

export interface ColumnsOnView {
	readonly id: string;
	readonly columns: Shown;
}

interface At {
	readonly person: string;
	readonly route: RouteValue;
	readonly views: Kept[string] | undefined;
}

const columnsFrom = (columns: readonly string[], start: readonly string[]): Shown =>
	Object.fromEntries([
		...start.flatMap((id) => (columns.includes(id) ? [] : [[id, false] as const])),
		...columns.flatMap((id) => (start.includes(id) ? [] : [[id, true] as const]))
	]);

const count = (number: number, one: string, other: string) =>
	`${number} ${number === 1 ? one : other}`;

const isSameList = (a: readonly string[], b: readonly string[]) =>
	a.length === b.length && a.every((id) => b.includes(id));

export const viewOn = (
	kit: Kit,
	{ person, route, views }: At,
	changed: ColumnsOnView | null,
	kept: Shown,
	shownWith: (columns: Shown) => readonly string[]
) => {
	const { resource, noun } = kit;
	const seen = kit.seenBy(person);
	const isHidden = kit.mayHide(person);
	const all = (viewsIn({ views }) ?? []).filter((view) => isOn(view, resource));
	const view = all.find(({ id }) => id === route.search[SAVED_VIEW]) ?? null;
	const start = shownWith({});
	const ofView = view?.columns ? columnsFrom(view.columns, start) : kept;
	const current = changed && changed.id === view?.id ? changed.columns : ofView;
	const columns = view ? current : undefined;
	const shown = shownWith(columns ?? kept);

	const asked = askedIn(resource, route.search);
	const filters = Object.fromEntries(
		Object.entries(asked).filter(([field, values]) => !isHidden(field) && values.length > 0)
	) as Content['filters'];
	const listing = listingOf(seen, route.search as unknown as ListAddress<AnyResource>);
	const isSorted = route.search['sort'] !== undefined;
	const now: Content = {
		search: listing.search,
		filters,
		sort: isSorted ? listing.sort : null,
		columns: shown
	};

	const parts = view && partsOf(kit, person, view);
	const saved = parts?.content;
	const fields = [...new Set([...Object.keys(filters), ...Object.keys(saved?.filters ?? {})])];
	const differing = saved
		? fields.filter((field) => !isSameFilter(filters[field], saved.filters[field]))
		: [];
	const [order, before] = [orderIn(seen, now), orderIn(seen, saved ?? now)];
	const isChanged =
		saved !== undefined &&
		(differing.length > 0 ||
			saved.search !== now.search ||
			order.by !== before.by ||
			order.descending !== before.descending ||
			!isSameList(shown, shownWith(ofView)));

	const closed = parts?.closed ?? [];
	const whole = view
		? {
				...now,
				search: parts?.isSearchClosed ? view.search : now.search,
				sort: now.sort ?? (parts?.isSortClosed ? view.sort : null),
				filters: {
					...filters,
					...Object.fromEntries(closed.map((field) => [field, view.filters[field] ?? []]))
				},
				columns: [
					...shown,
					...(view.columns ?? []).filter(
						(id) => id in resource.schema.fields && !kit.mayShow(person)(id)
					)
				]
			}
		: now;

	const set = Object.keys(filters).length;
	const keeps = [
		now.search !== '' && `the search for "${now.search}"`,
		set > 0 && count(set, 'filter', 'filters'),
		now.sort && `the order by ${kit.field(now.sort.by).title.toLowerCase()}`,
		count(shown.length, 'column', 'columns')
	].filter((part) => typeof part === 'string');

	const closedNames = [
		...closed.map((field) => kit.field(field).title),
		...(parts?.isSearchClosed ? ['its search'] : [])
	];
	const notices = [
		closedNames.length > 0 &&
			`This view also filters by ${listed(closedNames)}, which ${closedNames.length === 1 ? 'is' : 'are'} closed to you.`,
		parts?.hasGone && 'This view had a filter that the list no longer has.'
	].filter((notice) => typeof notice === 'string');

	return {
		columns,
		changedTo: (choice: Shown | null): ColumnsOnView | null =>
			view && choice && { id: view.id, columns: { ...columns, ...choice } },
		back: saved && addressOf(seen, saved),
		bar: {
			person,
			resource: resource.resourceName,
			lens: resource.lens?.lensId,
			view,
			now: whole,
			isChanged,
			isSet: now.search !== '' || set > 0 || now.sort !== null || !isSameList(shown, start),
			keeps: `It keeps ${listed(keeps)}.`
		},
		marks: (names: Names): Readonly<Record<string, string>> | undefined =>
			saved &&
			Object.fromEntries(
				entriesOf(kit, differing).map((entry) => {
					const isInView = membersOf(kit, entry, Object.keys(saved.filters)).length > 0;
					const words = entryWords(kit, entry, saved.filters, names);
					return [
						entry,
						!isInView ? 'Not in the view' : words ? `In the view: ${words}` : 'Not as in the view'
					];
				})
			),
		name: <Msg>(h: Html.H<Msg>): View.Content<Msg> | false =>
			view !== null &&
			h.p
				.class('min-w-0 text-sm wrap-anywhere text-muted-foreground')
				.attr('data-slot', 'view-name')
				.children(
					h.span.class('font-medium text-foreground').children(view.name),
					isChanged && ', changed'
				),
		besideChips: <Msg>(h: Html.H<Msg>, onReset: NoInfer<Msg>): View.Children<Msg, never> => [
			...closed.map((field) =>
				h.span
					.key(`closed ${field}`)
					.class(
						'flex h-9 shrink-0 items-center gap-1.5 rounded-md border border-dashed pr-3 pl-2.5 text-sm text-muted-foreground max-md:h-10'
					)
					.children(Icon(h, LockIcon, 'size-3.5'), kit.field(field).title)
			),
			isChanged &&
				Button(h, {
					variant: 'ghost',
					size: 'default',
					class: 'max-md:h-10',
					onPress: onReset
				})
					.key('reset')
					.children(Icon(h, UndoIcon), 'Reset')
		],
		notice: <Msg>(h: Html.H<Msg>): View.Content<Msg> | false =>
			notices.length > 0 &&
			h.p
				.class(
					'flex shrink-0 gap-2.5 rounded-md border border-[color-mix(in_oklab,var(--warning)_30%,var(--border))] bg-[color-mix(in_oklab,var(--warning)_7%,var(--background))] px-4 py-2.75 text-sm text-pretty'
				)
				.attr('role', 'status')
				.children(
					Icon(h, CircleAlertIcon, 'mt-0.5 size-4 shrink-0 text-warning-text'),
					h.span.children(
						`${notices.join(' ')} The list shows more ${noun.other} than the view kept.`
					)
				)
	};
};

export const listsFor = (
	entries: ReadonlyMap<string, Entry>,
	person: string,
	views: readonly SavedView[]
) =>
	views.toSorted(byName).flatMap((view) => {
		const whole = entries.get(view.resource);
		const list =
			view.lens === undefined
				? whole
				: whole?.lenses.find(({ resource }) => resource.lens?.lensId === view.lens);
		return whole && list?.mayOpen(person, 'list') ? [{ view, whole, list }] : [];
	});

export const linksWith = (
	entries: ReadonlyMap<string, Entry>,
	routes: AnyRoutes,
	links: readonly MenuLink[],
	{
		page,
		person,
		stored
	}: { readonly page: RouteValue; readonly person: string; readonly stored: Kept }
): readonly MenuLink[] => {
	const lists = listsFor(entries, person, viewsIn(stored) ?? []);
	const spot = spotOf(page);
	return links.map((link) => {
		const own = lists.filter(({ view }) => view.resource === link.entry);
		if (own.length === 0) return link;
		const views = own.map(({ view, list }) => ({
			label: view.name,
			entry: `view ${view.id}`,
			href: hrefOf(routes, list, person, view),
			active:
				spot?.screen === 'list' &&
				spot.resource === view.resource &&
				spot.lens === view.lens &&
				page.search[SAVED_VIEW] === view.id
		}));
		const isInView = views.some(({ active }) => active);
		return {
			...link,
			active: link.active && !isInView,
			...(link.lenses && {
				lenses: link.lenses.map((lens) => ({ ...lens, active: lens.active && !isInView }))
			}),
			views
		};
	});
};
