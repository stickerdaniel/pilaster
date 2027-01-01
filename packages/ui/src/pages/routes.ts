import * as Effect from 'effect/Effect';
import { memoize } from 'effect/Function';
import * as Option from 'effect/Option';
import * as Schema from 'effect/Schema';
import { Route } from 'effect/ui';
import {
	addressFields,
	CHECKED,
	COPY_OF,
	filterValueOf,
	lensOn,
	listsOf,
	PageSize,
	referencesIn,
	refuse,
	type AddressFields,
	type AnyDashboard,
	type AnyPage,
	type AnyPanel,
	type AnyResource
} from '#repo/core/internal';
import { once, onDemand } from '../on-demand.ts';
import { under } from '../under.ts';

type ListRoutes<Rs extends readonly AnyResource[]> = {
	readonly [R in Rs[number] as R['resourceName']]: Route.Route<
		string,
		Record<never, never>,
		AddressFields<R>
	>;
};

const FORMS = ['new', 'edit'] as const;
const SCREENS = ['list', 'calendar', 'import', 'record', ...FORMS] as const;
export type Screen = (typeof SCREENS)[number];

export interface Spot {
	readonly resource: string;
	readonly screen: Screen;
	readonly id: string | undefined;
	readonly lens: string | undefined;
}

const tagOf = (resourceName: string, screen: Screen, lens?: string) => {
	if (lens !== undefined) return `${resourceName}/list/${lens}`;
	return screen === 'list' ? resourceName : `${resourceName}/${screen}`;
};

export const pathOf = (resourceName: string) =>
	`/${resourceName.replace(/(?<=[a-z\d])(?=[A-Z])/g, '-').toLowerCase()}`;

export const addressOf = (routes: Pick<AnyRoutes, 'base'>, resourceName: string) =>
	under(routes.base(), pathOf(resourceName));

type Search = RouteValue['search'];

export const partOf = (search: Search, prefix: string): Search =>
	Object.fromEntries(
		Object.entries(search).flatMap(([key, value]) =>
			key.startsWith(prefix) ? [[key.slice(prefix.length), value]] : []
		)
	);

export const partAs = <Value>(prefix: string, part: Readonly<Record<string, Value>>) =>
	Object.fromEntries(Object.entries(part).map(([key, value]) => [`${prefix}${key}`, value]));

export const prefixOf = (list: string) => `${list}.`;

const Texts = Schema.optional(Schema.Array(Schema.String));
const Text = Schema.optional(Schema.String);

const routesIn = (resource: AnyResource): Readonly<Record<string, Route.Any>> => {
	const { resourceName, schema, create, copies, update, lenses, calendar, imports } = resource;
	const path = pathOf(resourceName);
	const params = { id: Schema.String };
	const parents = referencesIn(schema).map((field) => [field, Text]);
	const lists = listsOf(resource).map(({ name, resource: other }) =>
		partAs(prefixOf(name), addressFields(other, PageSize.literals))
	);
	return {
		[tagOf(resourceName, 'list')]: Route.make(path, { search: addressFields(resource) }),
		...Object.fromEntries(
			lenses.map((lens) => [
				tagOf(resourceName, 'list', lens.lensId),
				Route.make(pathOf(lens.lensId), { search: addressFields(lensOn(resource, lens)) })
			])
		),
		...(calendar && {
			[tagOf(resourceName, 'calendar')]: Route.make(`${path}/calendar`, {
				search: {
					view: Text,
					day: Text,
					...(calendar.beside && { [calendar.beside]: Texts, without: Texts })
				}
			})
		}),
		...(imports && { [tagOf(resourceName, 'import')]: Route.make(`${path}/import`) }),
		...(create && {
			[tagOf(resourceName, 'new')]: Route.make(`${path}/new`, {
				search: Object.fromEntries([...parents, ...(copies ? [[COPY_OF, Text] as const] : [])])
			})
		}),
		[tagOf(resourceName, 'record')]: Route.make(`${path}/:id`, {
			params,
			search: Object.assign({}, ...lists)
		}),
		...(update && { [tagOf(resourceName, 'edit')]: Route.make(`${path}/:id/edit`, { params }) })
	};
};

const tagsIn = (resource: AnyResource) => {
	const { resourceName, create, update, calendar, imports, lenses } = resource;
	const has = { list: true, calendar, import: imports, record: true, new: create, edit: update };
	return [
		...SCREENS.filter((screen) => has[screen]).map((screen) => tagOf(resourceName, screen)),
		...lenses.map(({ lensId }) => tagOf(resourceName, 'list', lensId))
	];
};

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
		lens,
		search = {}
	}: Partial<Pick<RouteValue, 'search'>> & {
		readonly id?: string | undefined;
		readonly lens?: string | undefined;
	} = {}
): RouteValue => ({
	_tag: tagOf(resource, screen, lens),
	params: id === undefined ? {} : { id },
	search
});

export const spotOf = ({ _tag, params }: RouteValue): Spot | undefined => {
	const [resource = '', screen = 'list', lens] = _tag.split('/');
	const known = SCREENS.find((name) => name === screen);
	return resource === '' || !known ? undefined : { resource, screen: known, id: params.id, lens };
};

export const isForm = (spot: Spot | undefined) => FORMS.some((form) => form === spot?.screen);

export const HOME = '/home';
export const SIGN_OUT = '/sign-out';
export const homeOf = (routes: AnyRoutes) => routes.print({ _tag: HOME, params: {}, search: {} });
export const NOT_FOUND: RouteValue = { _tag: '/not-found', params: {}, search: {} };

export const dashboardTo = (
	{ dashboardName }: Pick<AnyDashboard, 'dashboardName'>,
	search: RouteValue['search'] = {}
): RouteValue => ({ _tag: `/dashboards/${dashboardName}`, params: {}, search });

export const ownPageTo = (pageName: AnyPage['pageName']): RouteValue => ({
	_tag: `/pages/${pageName}`,
	params: {},
	search: {}
});

const dashboardRoute = ({ dashboardName, metrics, periods, startsWith }: AnyDashboard) => {
	const period = Schema.withDecodingDefaultKey(Effect.succeed(startsWith))(
		Schema.Literals(periods)
	);
	const isUsed = metrics.some(({ period }) => period !== undefined);
	return Route.make(pathOf(dashboardName), isUsed ? { search: { period } } : {});
};

export const parseRoute = (routes: AnyRoutes, url: string) =>
	Option.getOrElse(routes.parse(url), () => NOT_FOUND) as RouteValue;

const checkAddresses = (
	{ resources, dashboards, pages }: Pick<AnyPanel, 'resources' | 'dashboards' | 'pages'>,
	frame: object
) => {
	const taken = new Map([[SIGN_OUT, 'sign-out']]);
	const claim = (path: string, name: string) => {
		const other = taken.get(path);
		if (other) refuse(`The ${name} and the ${other} have the address ${path}. Rename one.`);
		taken.set(path, name);
	};
	for (const { dashboardName } of dashboards)
		claim(pathOf(dashboardName), `dashboard ${dashboardName}`);
	for (const { pageName } of pages) claim(pathOf(pageName), `page ${pageName}`);
	for (const resource of resources) {
		const { resourceName, lenses } = resource;
		for (const list of [resource, ...lenses.map((lens) => lensOn(resource, lens))])
			for (const field of list.filters)
				Schema.toCodecStringTree(filterValueOf(list, field, 'written'));
		if (resourceName in frame || resourceName === 'then')
			refuse(`The routes have a member ${resourceName}, so give the resource another name`);
		claim(Route.make(pathOf(resourceName)).path, `resource ${resourceName}`);
		for (const { lensId } of lenses) claim(pathOf(lensId), `lens ${lensId}`);
	}
};

export const routesOf = <P extends AnyPanel>({ resources, dashboards, pages }: P) => {
	const frame = unionOf({
		[HOME]: Route.make('/'),
		[SIGN_OUT]: Route.make(SIGN_OUT),
		...Object.fromEntries(
			dashboards.map((dashboard) => [dashboardTo(dashboard)._tag, dashboardRoute(dashboard)])
		),
		...Object.fromEntries(
			pages.map(({ pageName }) => [ownPageTo(pageName)._tag, Route.make(pathOf(pageName))])
		),
		[NOT_FOUND._tag]: Route.make('/*')
	});
	const unions = [frame];
	const build = (routes: Readonly<Record<string, Route.Any>>) => {
		const union = unionOf(routes);
		union.setBase(frame.base());
		unions.push(union);
		return union;
	};
	const unionFor = memoize((resource: AnyResource) => build(routesIn(resource)));

	if (CHECKED) checkAddresses({ resources, dashboards, pages }, frame);
	const byPath = new Map<string, AnyResource>();
	const byTag = new Map<PropertyKey, AnyResource>();
	const routes: AnyRoutes['routes'] = { ...frame.routes };
	for (const resource of resources) {
		const { resourceName, lenses } = resource;
		const { path } = Route.make(pathOf(resourceName));
		byPath.set(path, resource);
		for (const { lensId } of lenses) byPath.set(pathOf(lensId), resource);
		for (const tag of tagsIn(resource)) {
			byTag.set(tag, resource);
			Object.defineProperty(routes, tag, {
				enumerable: true,
				get: () => unionFor(resource).routes[tag]
			});
		}
	}
	const unionWith = (tag: PropertyKey) => {
		const resource = byTag.get(tag);
		return resource && unionFor(resource);
	};
	const unionAt = ({ _tag }: RouteValue) => unionWith(_tag) ?? frame;

	const resolve = (url: string) =>
		Option.map(frame.resolve(url), (found) => {
			if (!found.notFound) return found;
			const { params } = found.route as RouteValue & { readonly params: { readonly '*': string } };
			const resource = byPath.get(`/${params['*'].split('/')[0]}`);
			return Option.getOrElse(
				resource ? unionFor(resource).resolve(url) : Option.none(),
				() => found
			);
		});
	const whole = once(() => build({ ...routes }));
	return onDemand(
		{
			routes,
			resolve,
			parse: (url: string) => Option.map(resolve(url), ({ route }) => route),
			print: (route: RouteValue) => unionAt(route).print(route),
			printPath: (route: RouteValue) => unionAt(route).printPath(route),
			make: (route: RouteValue) => unionAt(route).make(route),
			catchAll: frame.catchAll,
			base: frame.base,
			setBase: (base: string) => unions.forEach((union) => union.setBase(base))
		},
		(tag) => unionWith(tag) ?? whole()
	) as unknown as Route.Union<ListRoutes<P['resources']>>;
};
