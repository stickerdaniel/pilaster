import { memoize } from 'effect/Function';
import * as Option from 'effect/Option';
import * as Schema from 'effect/Schema';
import {
	filterableIn,
	filterValueOf,
	SAVED_VIEW,
	SavedView,
	startOrder,
	TeamView,
	type AnyResource,
	type ViewPlace
} from '#repo/core/internal';
import { OPENED_VIEWS, TEAM, VIEWS } from './late-views.ts';
import type { Kit } from './kit.ts';
import { REMOVES, type Kept } from './person-store.ts';
import { routeTo, type AnyRoutes, type RouteValue } from './routes.ts';

export const AnyView = Schema.Union([TeamView, SavedView]);
export type AnyView = typeof AnyView.Type;

const removalFrom = Schema.decodeUnknownOption(Schema.Struct({ view: AnyView }));

const listFrom = <A>(from: (view: unknown) => Option.Option<A>) =>
	memoize((held: object) => {
		const { list } = held as { readonly list?: unknown };
		return Array.isArray(list)
			? list.flatMap((view): readonly A[] => Option.toArray(from(view)))
			: null;
	});
const teamViewFrom = Schema.decodeUnknownOption(TeamView);
const ownFrom = listFrom(Schema.decodeUnknownOption(SavedView));
const teamFrom = listFrom(teamViewFrom);
const openedFrom = memoize((held: object): Readonly<Record<string, TeamView>> =>
	Object.fromEntries(
		Object.entries(held).flatMap(([key, view]) =>
			Option.toArray(teamViewFrom(view)).map((view) => [key, view])
		)
	)
);

const NOTHING = {};
const heldIn = (kept: Kept, key: string): Readonly<Record<string, unknown>> => {
	const held = kept[key];
	return typeof held === 'object' ? held : NOTHING;
};

export const viewsIn = (kept: Kept) => ownFrom(heldIn(kept, VIEWS));
export const teamIn = (kept: Kept) => teamFrom(heldIn(kept, TEAM));
export const openedIn = (kept: Kept) => openedFrom(heldIn(kept, OPENED_VIEWS));
export const allIn = (kept: Kept): readonly AnyView[] => [
	...(viewsIn(kept) ?? []),
	...(teamIn(kept) ?? [])
];
export const settledIn = (kept: Kept, key: typeof VIEWS | typeof TEAM) => {
	const { at } = heldIn(kept, key);
	return Number.isFinite(at) ? Number(at) : 0;
};
export const removalIn = (kept: Kept) => Option.getOrUndefined(removalFrom(kept[REMOVES]))?.view;

export type Content = Pick<SavedView, 'search' | 'filters' | 'sort' | 'columns'>;

export const isTeam = (view: AnyView): view is TeamView => 'version' in view;
export const keyOf = (view: AnyView) => (isTeam(view) ? `team.${view.id}` : view.id);
export const viewAt = <V extends AnyView>(views: readonly V[], key: unknown): V | null => {
	const other = typeof key === 'string' && key.replace(/^team\./, '');
	return views.find((view) => keyOf(view) === key) ?? views.find(({ id }) => id === other) ?? null;
};
export const placeOf = ({ id, resource, lens }: ViewPlace): ViewPlace => ({
	id,
	resource,
	...(lens !== undefined && { lens })
});
export const savedOf = (view: AnyView): SavedView => {
	const { name, search, filters, sort, columns } = view;
	return { ...placeOf(view), name, search, filters, sort, ...(columns && { columns }) };
};

type Readable = Pick<Kit, 'resource' | 'seenBy' | 'closedTo'>;

export const listed = (names: readonly string[]) =>
	names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;

export const partsOf = (
	{ resource, seenBy, closedTo }: Readable,
	person: string,
	view: Content & Partial<TeamView>
) => {
	const [seen, isClosed] = [seenBy(person), closedTo(person)];
	const known = filterableIn(resource);
	const { closedFilters = [], hasGoneParts = false } = view;
	const closed = [...new Set([...closedFilters, ...Object.keys(view.filters)])].filter(
		(field) => known.includes(field) && isClosed(field)
	);
	const search = view.search.trim();
	let hasGone = hasGoneParts || (search !== '' && resource.search.length === 0);
	const filters = Object.fromEntries(
		Object.entries(view.filters).flatMap(([field, values]) => {
			if (closed.includes(field)) return [];
			const isValid = known.includes(field)
				? Schema.is(Schema.toType(filterValueOf(resource, field, 'written')))
				: () => false;
			const valid = values.filter((value) => isValid(value));
			hasGone ||= valid.length < values.length;
			return valid.length > 0 ? [[field, valid]] : [];
		})
	);
	const { sort } = view;
	return {
		closed,
		hasGone,
		isSortClosed:
			sort !== null && resource.sorts.includes(sort.by) && !seen.sorts.includes(sort.by),
		isSearchClosed: search !== '' && resource.search.length > 0 && seen.search.length === 0,
		content: {
			search: seen.search.length > 0 ? search : '',
			filters,
			sort: sort && seen.sorts.includes(sort.by) ? sort : null
		}
	};
};

const canonical = (value: unknown): string => {
	if (typeof value !== 'object' || value === null) return JSON.stringify(value);
	const parts = Object.entries(value).filter(([, part]) => part !== undefined);
	return `{${parts.map(([key, part]) => `${JSON.stringify(key)}:${canonical(part)}`).toSorted()}}`;
};
export const isSameFilter = (a: readonly unknown[] = [], b: readonly unknown[] = []) =>
	`${a.map(canonical).toSorted()}` === `${b.map(canonical).toSorted()}`;

export const orderIn = (seen: AnyResource, { sort, filters }: Content) =>
	sort ?? startOrder(seen, filters as never);

export const addressOf = (seen: AnyResource, content: Content): RouteValue['search'] => {
	const { search, filters, sort } = content;
	const start = startOrder(seen, filters as never);
	const isStart = !sort || (sort.by === start.by && sort.descending === start.descending);
	return {
		...Object.fromEntries(filterableIn(seen).map((field) => [field, undefined])),
		...filters,
		search,
		sort: isStart ? undefined : `${sort.by}.${sort.descending ? 'desc' : 'asc'}`
	};
};

const defined = (search: RouteValue['search']) =>
	Object.fromEntries(Object.entries(search).filter(([, value]) => value !== undefined));

export const hrefOf = (routes: AnyRoutes, list: Readable, person: string, view: AnyView) => {
	const { resource, lens } = view;
	const search = {
		...addressOf(list.seenBy(person), partsOf(list, person, view).content),
		[SAVED_VIEW]: keyOf(view)
	};
	return routes.print(routes.make(routeTo(resource, 'list', { lens, search: defined(search) })));
};

export const isOn = (view: AnyView, { resourceName, lens }: AnyResource) =>
	view.resource === resourceName && view.lens === lens?.lensId;

export const byName = (a: AnyView, b: AnyView) => a.name.localeCompare(b.name, 'en');
