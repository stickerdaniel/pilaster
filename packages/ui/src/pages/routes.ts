import { memoize } from 'effect/Function';
import * as Option from 'effect/Option';
import * as Schema from 'effect/Schema';
import { Route } from 'effect/ui';
import {
	addressFields,
	refuse,
	type AddressFields,
	type AnyPanel,
	type AnyResource
} from '#repo/core';
import { onDemand } from '../on-demand.ts';

type ListRoutes<Rs extends readonly AnyResource[]> = {
	readonly [R in Rs[number] as R['resourceName']]: Route.Route<
		string,
		Record<never, never>,
		AddressFields<R>
	>;
};

const FORMS = ['new', 'edit'] as const;
const SCREENS = ['list', 'record', ...FORMS] as const;
export type Screen = (typeof SCREENS)[number];

export interface Spot {
	readonly resource: string;
	readonly screen: Screen;
	readonly id: string | undefined;
}

const tagOf = (resourceName: string, screen: Screen) =>
	screen === 'list' ? resourceName : `${resourceName}/${screen}`;

const pathOf = (resourceName: string) =>
	`/${resourceName.replace(/(?<=[a-z\d])(?=[A-Z])/g, '-').toLowerCase()}`;

const id = { params: { id: Schema.String } };

const routesIn = (resource: AnyResource): Readonly<Record<string, Route.Any>> => {
	const { resourceName, create, update } = resource;
	const path = pathOf(resourceName);
	return {
		[tagOf(resourceName, 'list')]: Route.make(path, { search: addressFields(resource) }),
		...(create && { [tagOf(resourceName, 'new')]: Route.make(`${path}/new`) }),
		[tagOf(resourceName, 'record')]: Route.make(`${path}/:id`, id),
		...(update && { [tagOf(resourceName, 'edit')]: Route.make(`${path}/:id/edit`, id) })
	};
};

const tagsIn = ({ resourceName, create, update }: AnyResource) =>
	SCREENS.filter((screen) => (screen === 'new' ? create : screen !== 'edit' || update)).map(
		(screen) => tagOf(resourceName, screen)
	);

export const RouteValue = Schema.Struct({
	_tag: Schema.String,
	params: Schema.Struct({ id: Schema.optionalKey(Schema.String) }),
	search: Schema.Record(Schema.String, Schema.Unknown)
});
export type RouteValue = typeof RouteValue.Type;

export interface AnyRoutes extends Route.AnyUnion {
	readonly Type: RouteValue;
	readonly routes: Readonly<Record<string, Route.Any>>;
	readonly make: (route: RouteValue) => RouteValue;
}

const unionOf = (routes: Readonly<Record<string, Route.Any>>) =>
	Route.union(routes) as unknown as AnyRoutes;

export const routeTo = (
	resource: string,
	screen: Screen,
	{
		id,
		search = {}
	}: Partial<Pick<RouteValue, 'search'>> & { readonly id?: string | undefined } = {}
): RouteValue => ({
	_tag: tagOf(resource, screen),
	params: id === undefined ? {} : { id },
	search
});

export const spotOf = ({ _tag, params }: RouteValue): Spot | undefined => {
	const [resource = '', screen = 'list'] = _tag.split('/');
	const known = SCREENS.find((name) => name === screen);
	return resource === '' || !known ? undefined : { resource, screen: known, id: params.id };
};

export const isForm = (spot: Spot | undefined) => FORMS.some((form) => form === spot?.screen);

export const HOME = '/home';
export const SIGN_OUT = '/sign-out';
export const NOT_FOUND: RouteValue = { _tag: '/not-found', params: {}, search: {} };

export const parseRoute = (routes: AnyRoutes, url: string) =>
	Option.getOrElse(routes.parse(url), () => NOT_FOUND) as RouteValue;

export const routesOf = <P extends AnyPanel>({ resources }: P) => {
	const frame = unionOf({
		[HOME]: Route.make('/'),
		[SIGN_OUT]: Route.make(SIGN_OUT),
		[NOT_FOUND._tag]: Route.make('/*')
	});
	for (const { resourceName } of resources) {
		Route.make(pathOf(resourceName));
		if (resourceName in frame || resourceName === 'then')
			refuse(`The routes have a member ${resourceName}, so give the resource another name`);
	}

	const unions = [frame];
	const based = (routes: Readonly<Record<string, Route.Any>>) => {
		const union = unionOf(routes);
		union.setBase(frame.base());
		unions.push(union);
		return union;
	};
	const unionFor = memoize((resource: AnyResource) => based(routesIn(resource)));
	const unionAt = ({ _tag }: RouteValue) => {
		const resource = resources.find(({ resourceName }) => resourceName === _tag.split('/')[0]);
		return resource ? unionFor(resource) : frame;
	};
	const each = (read: (union: AnyRoutes, tag: string) => unknown) =>
		Object.fromEntries(
			resources.flatMap((resource) =>
				tagsIn(resource).map((tag) => [
					tag,
					{ enumerable: true, get: () => read(unionFor(resource), tag) }
				])
			)
		);

	const routes: AnyRoutes['routes'] = Object.create(null, {
		...each((union, tag) => union.routes[tag]),
		...Object.getOwnPropertyDescriptors(frame.routes)
	});
	const resolve = (url: string) =>
		Option.map(frame.resolve(url), (found) => {
			if (!found.notFound) return found;
			const { params } = found.route as RouteValue & { readonly params: { readonly '*': string } };
			const path = `/${params['*'].split('/')[0]}`;
			const resource = resources.find(({ resourceName }) => pathOf(resourceName) === path);
			return Option.getOrElse(
				resource ? unionFor(resource).resolve(url) : Option.none(),
				() => found
			);
		});
	const own = {
		routes,
		resolve,
		parse: (url: string) => Option.map(resolve(url), ({ route }) => route),
		print: (route: RouteValue) => unionAt(route).print(route),
		printPath: (route: RouteValue) => unionAt(route).printPath(route),
		make: (route: RouteValue) => unionAt(route).make(route),
		catchAll: frame.catchAll,
		base: frame.base,
		setBase: (base: string) => unions.forEach((union) => union.setBase(base))
	};
	return onDemand(
		Object.defineProperties(
			own,
			each((union, tag) => Reflect.get(union, tag))
		),
		() => based({ ...routes })
	) as unknown as Route.Union<ListRoutes<P['resources']>>;
};

export const listHrefOf = (routes: AnyRoutes, resourceName: string) =>
	routes.print({ ...NOT_FOUND, params: { '*': pathOf(resourceName).slice(1) } });
