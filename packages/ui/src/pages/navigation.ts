import * as Equal from 'effect/Equal';
import * as Struct from 'effect/Struct';
import type { Entry } from './kit.ts';
import {
	HOME,
	isForm,
	NOT_FOUND,
	parseRoute,
	routeTo,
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
	readonly listIsBefore: boolean;
	readonly pageIsBefore: boolean;
	readonly behind: string | null;
}

export const resourceIn = (route: RouteValue) => spotOf(route)?.resource;

export const recordIn = (route: RouteValue) => {
	const spot = spotOf(route);
	return spot?.id === undefined ? undefined : { resource: spot.resource, id: spot.id };
};

export const opensForm = (route: RouteValue) => isForm(spotOf(route));

const isList = (route: RouteValue) => spotOf(route)?.screen === 'list';

export const navigationOf = (routes: AnyRoutes, entries: ReadonlyMap<string, Entry>) => {
	const samePage = (a: RouteValue, b: RouteValue) => routes.printPath(a) === routes.printPath(b);
	const sameRoute = (a: RouteValue, b: RouteValue) => routes.print(a) === routes.print(b);

	const listOf = (resource: string) =>
		parseRoute(routes, entries.get(resource)?.listHref ?? NOT_FOUND._tag);

	const homeHref = (person: string) => {
		const [first] = entries.values();
		const open = [...entries.values()].find(({ mayOpen }) => mayOpen(person, 'list')) ?? first;
		return open?.listHref ?? routes.print(NOT_FOUND);
	};
	const homeOf = (person: string) => parseRoute(routes, homeHref(person));

	const visible = (route: RouteValue, person: string): RouteValue => {
		if (route._tag === HOME) return homeOf(person);
		const entry = entries.get(resourceIn(route) ?? '');
		if (!entry || !isList(route)) return route;
		const { search, filters, sorts } = entry.seenBy(person);
		const asked = Struct.omit(route.search, ['cursor']);
		const [by = ''] = String(asked['sort']).split('.');
		const isSeen = (key: string) => filters.includes(key) || !entry.resource.filters.includes(key);
		const kept = {
			...Object.fromEntries(Object.entries(asked).filter(([key]) => isSeen(key))),
			...(search.length === 0 && { search: '' }),
			...(!sorts.includes(by) && { sort: `${sorts[0]}.asc` })
		};
		return Equal.equals(kept, asked) ? route : { ...route, search: { ...kept, page: 1 } };
	};

	const pageFor = (
		route: RouteValue,
		{ page, lists }: { readonly page: RouteValue | null; readonly lists: Trail['lists'] },
		person: string
	): RouteValue => {
		const spot = spotOf(route);
		if (!spot) return route._tag === NOT_FOUND._tag ? route : (page ?? homeOf(person));
		if (!isForm(spot)) return route;
		if (spot.screen === 'new') return lists[spot.resource] ?? listOf(spot.resource);
		return page && isList(page) && resourceIn(page) === spot.resource
			? page
			: routeTo(spot.resource, 'record', { id: spot.id });
	};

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
			listIsBefore: false,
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
			listIsBefore: stays ? trail.listIsBefore : isList(trail.page) && here === before && follows,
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
		listOf,
		homeHref,
		visible,
		start,
		arrive,
		waitsFor
	};
};
