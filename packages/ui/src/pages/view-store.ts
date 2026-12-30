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
import { VIEWS } from './late-views.ts';
import type { Kit } from './kit.ts';
import type { Kept } from './person-store.ts';
import { routeTo, type AnyRoutes, type RouteValue } from './routes.ts';

export const AnyView = Schema.Union([TeamView, SavedView]);
export type AnyView = typeof AnyView.Type;

export const Opened = Schema.Record(Schema.String, TeamView);
export type Opened = typeof Opened.Type;

const Removal = Schema.Struct({ id: Schema.String, tab: Schema.String, view: AnyView });

const removalFrom = Schema.decodeUnknownOption(Removal);

const listFrom = <A>(name: 'list' | 'team', from: (view: unknown) => Option.Option<A>) =>
	memoize((held: object) => {
		const { [name]: list } = held as { readonly [_ in typeof name]?: unknown };
		return Array.isArray(list)
			? list.flatMap((view): readonly A[] => Option.toArray(from(view)))
			: null;
	});
const ownFrom = listFrom('list', Schema.decodeUnknownOption(SavedView));
const teamFrom = listFrom('team', Schema.decodeUnknownOption(TeamView));
const openedFrom = memoize((held: object) =>
	Option.getOrElse(
		Schema.decodeUnknownOption(Opened)((held as { readonly opened?: unknown }).opened),
		(): Opened => ({})
	)
);

type Holder = { readonly [VIEWS]?: Kept[string] | undefined };

const heldIn = (kept: Holder): Readonly<Record<string, unknown>> => Object(kept[VIEWS] ?? {});

export const viewsIn = (kept: Holder) => ownFrom(heldIn(kept));
export const teamIn = (kept: Holder) => teamFrom(heldIn(kept));
export const openedIn = (kept: Holder) => openedFrom(heldIn(kept));
export const allIn = (kept: Holder): readonly AnyView[] => [
	...(viewsIn(kept) ?? []),
	...(teamIn(kept) ?? [])
];
export const settledIn = (kept: Holder, of: 'at' | 'teamAt' = 'at') => {
	const { [of]: at } = heldIn(kept);
	return Number.isFinite(at) ? Number(at) : 0;
};
export const removalIn = (kept: Holder) =>
	Option.getOrUndefined(removalFrom(heldIn(kept)['removes']));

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

type Readable = Pick<Kit, 'resource' | 'seenBy' | 'mayHide'>;

export const listed = (names: readonly string[]) =>
	names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;

export const partsOf = (
	{ resource, seenBy, mayHide }: Readable,
	person: string,
	view: Content & Partial<TeamView>
) => {
	const [seen, isHidden] = [seenBy(person), mayHide(person)];
	const known = filterableIn(resource);
	const { closedFilters = [], hasGoneParts = false } = view;
	const closed = [...new Set([...closedFilters, ...Object.keys(view.filters)])].filter(
		(field) => known.includes(field) && isHidden(field)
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
