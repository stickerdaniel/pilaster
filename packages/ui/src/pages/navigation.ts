import type { Kit } from './kit.ts';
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

export const navigationOf = (routes: AnyRoutes, kits: ReadonlyMap<string, Kit>) => {
	const samePage = (a: RouteValue, b: RouteValue) => routes.printPath(a) === routes.printPath(b);
	const sameRoute = (a: RouteValue, b: RouteValue) => routes.print(a) === routes.print(b);

	const listOf = (resource: string) =>
		parseRoute(routes, kits.get(resource)?.listHref ?? NOT_FOUND._tag);

	const homeOf = (person: string) => {
		const [first] = kits.keys();
		const open = [...kits].find(([, kit]) => kit.mayOpen(person, 'list'))?.[0] ?? first;
		return open === undefined ? NOT_FOUND : listOf(open);
	};

	const visible = (route: RouteValue, person: string): RouteValue => {
		if (route._tag === HOME) return homeOf(person);
		const kit = kits.get(resourceIn(route) ?? '');
		if (!kit || !isList(route)) return route;
		const { filters, sorts } = kit.seenBy(person);
		const hidden = kit.resource.filters.filter((field) => !filters.includes(field));
		const search = Object.fromEntries(
			Object.entries(route.search).filter(([key]) => !hidden.includes(key))
		);
		const [by = ''] = String(search['sort']).split('.');
		return {
			...route,
			search: sorts.includes(by) ? search : { ...search, sort: `${sorts[0]}.asc` }
		};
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
			kits.get(target.resource)?.mayOpen(person, 'record') === true
		);
	};

	return {
		parse: (url: string) => parseRoute(routes, url),
		samePage,
		sameRoute,
		listOf,
		homeOf,
		visible,
		start,
		arrive,
		waitsFor
	};
};
