import * as Equal from 'effect/Equal';
import * as Struct from 'effect/Struct';
import { COPY_OF, filterableIn } from '#repo/core/internal';
import { ARCHIVED } from './archive.ts';
import { lensOf, type Board, type Entry } from './kit.ts';
import type { OwnPage } from './own-page.ts';
import {
	HOME,
	isForm,
	NOT_FOUND,
	parseRoute,
	partAs,
	partOf,
	prefixOf,
	routeTo,
	SIGN_OUT,
	spotOf,
	type AnyRoutes,
	type RouteValue
} from './routes.ts';

export interface Place {
	readonly route: RouteValue;
	readonly index: number;
}

export interface Trail {
	readonly place: Place;
	readonly page: RouteValue;
	readonly lists: Readonly<Record<string, RouteValue>>;
	readonly listAt: number | null;
	readonly pageIsBefore: boolean;
	readonly behind: string | null;
}

export const resourceIn = (route: RouteValue) => spotOf(route)?.resource;

export const recordIn = (route: RouteValue) => {
	const spot = spotOf(route);
	return spot?.id === undefined ? undefined : { resource: spot.resource, id: spot.id };
};

export const readIn = (route: RouteValue) => {
	const copied = route.search[COPY_OF];
	return typeof copied === 'string'
		? { resource: resourceIn(route) ?? '', id: copied }
		: recordIn(route);
};

export const opensForm = (route: RouteValue) => isForm(spotOf(route));

const isList = (route: RouteValue) => spotOf(route)?.screen === 'list';
const isCalendar = (route: RouteValue) => spotOf(route)?.screen === 'calendar';
const isImport = (route: RouteValue) => spotOf(route)?.screen === 'import';
const showsMany = (route: RouteValue) => isList(route) || isCalendar(route);

export const navigationOf = (
	routes: AnyRoutes,
	entries: ReadonlyMap<string, Entry>,
	boards: readonly Board[],
	ownPages: readonly OwnPage[]
) => {
	const samePage = (a: RouteValue, b: RouteValue) => routes.printPath(a) === routes.printPath(b);
	const sameRoute = (a: RouteValue, b: RouteValue) => routes.print(a) === routes.print(b);

	const listOf = (resource: string) =>
		parseRoute(routes, entries.get(resource)?.listHref ?? NOT_FOUND._tag);

	const calendarHref = (resource: string) => routes.print(routeTo(resource, 'calendar'));

	const boardAt = ({ _tag }: RouteValue) => boards.find(({ tag }) => tag === _tag);
	const boardsFor = (person: string) => boards.filter(({ isFor }) => isFor(person));

	const ownPagesFor = (person: string) => ownPages.filter(({ mayOpen }) => mayOpen(person));
	const ownPageAt = ({ _tag }: RouteValue, person: string) =>
		ownPagesFor(person).find(({ tag }) => tag === _tag);

	const dashboardTitle = (person: string) => {
		const [first, ...others] = boardsFor(person);
		return others.length === 0 && first ? first.title : 'Dashboard';
	};

	const homeHref = (person: string) => {
		const [board] = boardsFor(person);
		if (board) return board.href;
		const lists = [...entries.values()];
		const open = lists.filter(({ mayOpen }) => mayOpen(person, 'list'));
		const first = open.find(({ resource }) => resource.inMenu)?.listHref;
		const href = first ?? ownPagesFor(person)[0]?.href ?? (open[0] ?? lists[0])?.listHref;
		return href ?? routes.print(NOT_FOUND);
	};
	const homeOf = (person: string) => parseRoute(routes, homeHref(person));

	const visibleIn = (entry: Entry, given: RouteValue['search'], person: string) => {
		const seen = entry.seenBy(person);
		const { search, sorts } = seen;
		const [filterable, isClosed] = [filterableIn(entry.resource), entry.closedTo(person)];
		const asked = Struct.omit(given, ['cursor']);
		const [by = ''] = String(asked['sort'] ?? '').split('.');
		const isDecided = !entry.resource.lens && entry.deciding(person, asked).length > 0;
		const isSeen = (key: string) => {
			if (key === 'sort') return sorts.includes(by);
			return !filterable.includes(key) || !(isClosed(key) || (key === ARCHIVED && isDecided));
		};
		const kept = {
			...Object.fromEntries(Object.entries(asked).filter(([key]) => isSeen(key))),
			...(search.length === 0 && { search: '' })
		};
		return Equal.equals(kept, asked) ? given : { ...kept, page: 1 };
	};

	const visible = (route: RouteValue, person: string): RouteValue => {
		const board = boardAt(route);
		if (route._tag === HOME || board?.isFor(person) === false) return homeOf(person);
		const spot = spotOf(route);
		const entry = entries.get(spot?.resource ?? '');
		if (!entry || isForm(spot) || isCalendar(route) || isImport(route)) return route;
		if (isList(route)) {
			const listed = lensOf(entry, spot?.lens) ?? entry;
			if (spot?.lens && !listed.mayOpen(person, 'list')) return route;
			const search = visibleIn(listed, route.search, person);
			return search === route.search ? route : { ...route, search };
		}
		return entry.lists(person).reduce((seen, { name, resource }) => {
			const listed = entries.get(resource.resourceName);
			const prefix = prefixOf(name);
			const given = partOf(seen.search, prefix);
			const search = listed ? visibleIn(listed, given, person) : given;
			if (search === given) return seen;
			const others = Struct.omit(seen.search, Object.keys(partAs(prefix, given)));
			return { ...seen, search: { ...others, ...partAs(prefix, search) } };
		}, route);
	};

	const parentOf = (route: RouteValue, person: string) => {
		const spot = spotOf(route);
		if (spot?.screen !== 'new') return undefined;
		for (const [parent, entry] of entries)
			for (const { resource, through } of entry.lists(person)) {
				const id = route.search[through];
				if (resource.resourceName === spot.resource && typeof id === 'string')
					return { page: routes.make(routeTo(parent, 'record', { id })), through, id };
			}
		return undefined;
	};

	const showsRowsOf = (page: RouteValue, resource: string, person: string) => {
		const shown = resourceIn(page) ?? '';
		if (showsMany(page)) return shown === resource;
		const lists = entries.get(shown)?.lists(person) ?? [];
		return lists.some(({ resource: { resourceName } }) => resourceName === resource);
	};

	const pageFor = (
		route: RouteValue,
		{ page, lists }: { readonly page: RouteValue | null; readonly lists: Trail['lists'] },
		person: string
	): RouteValue => {
		const spot = spotOf(route);
		if (!spot) return [HOME, SIGN_OUT].includes(route._tag) ? (page ?? homeOf(person)) : route;
		const entry = entries.get(spot.resource);
		const lens = entry && lensOf(entry, spot.lens);
		const isClosed =
			(lens && !lens.mayOpen(person, 'list')) ||
			(isCalendar(route) && !entry?.calendarFor(person)) ||
			(isImport(route) && !entry?.mayImport(person));
		if (isClosed) return parseRoute(routes, NOT_FOUND._tag);
		if (!isForm(spot)) return route;
		if (spot.screen === 'new') {
			const parent = parentOf(route, person);
			if (parent) return page && samePage(page, parent.page) ? page : parent.page;
			const stays =
				page &&
				resourceIn(page) === spot.resource &&
				(isCalendar(page) || (route.search[COPY_OF] ?? '') === recordIn(page)?.id);
			return stays ? page : (lists[spot.resource] ?? listOf(spot.resource));
		}
		const own = routes.make(routeTo(spot.resource, 'record', { id: spot.id }));
		return page && (showsRowsOf(page, spot.resource, person) || samePage(page, own)) ? page : own;
	};

	const pageNow = ({ place, page, lists }: Trail, person: string) =>
		pageFor(place.route, { page: pageFor(page, { page, lists }, person), lists }, person);

	const listsWith = (lists: Trail['lists'], page: RouteValue): Trail['lists'] => {
		const resource = resourceIn(page);
		return resource !== undefined && isList(page) ? { ...lists, [resource]: page } : lists;
	};

	const start = (place: Place, person: string): Trail => {
		const page = pageFor(visible(place.route, person), { page: null, lists: {} }, person);
		return {
			place,
			page,
			lists: listsWith({}, page),
			listAt: null,
			pageIsBefore: false,
			behind: null
		};
	};

	const arrive = (
		trail: Trail,
		place: Place,
		person: string,
		behind: RouteValue | null = trail.page
	): Trail => {
		const page = pageFor(place.route, { page: behind, lists: trail.lists }, person);
		const stays = samePage(page, trail.page);
		const follows = place.index === trail.place.index + 1;
		const [here, before] = [resourceIn(page), resourceIn(trail.page)];
		return {
			place,
			page,
			lists: listsWith(trail.lists, page),
			listAt: stays
				? trail.listAt
				: showsMany(trail.page) && here === before && follows
					? trail.place.index
					: null,
			pageIsBefore: opensForm(place.route) && stays && follows,
			behind: here === before ? trail.behind : (before ?? null)
		};
	};

	const waitsFor = (route: RouteValue, current: RouteValue, person: string) => {
		const [target, shown] = [recordIn(route), recordIn(current)];
		return (
			target !== undefined &&
			(target.id !== shown?.id || target.resource !== shown.resource) &&
			entries.get(target.resource)?.mayOpen(person, 'record') === true
		);
	};

	return {
		parse: (url: string) => parseRoute(routes, url),
		samePage,
		sameRoute,
		calendarHref,
		listOf,
		boardAt,
		boardsFor,
		ownPageAt,
		ownPagesFor,
		dashboardTitle,
		homeHref,
		visible,
		pageNow,
		parentOf,
		start,
		arrive,
		waitsFor
	};
};

export type Navigation = ReturnType<typeof navigationOf>;
