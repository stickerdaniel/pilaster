import * as Option from 'effect/Option';
import * as Schema from 'effect/Schema';
import { Route } from 'effect/ui';
import { addressFields, type AnyPanel, type AnyResource, type AddressFields } from '#repo/core';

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

export const routesOf = <P extends AnyPanel>(panel: P) => {
	const pages: Readonly<Record<string, Route.Any>> = Object.fromEntries(
		panel.resources.flatMap((resource) => {
			const { resourceName, create, update } = resource;
			const path = pathOf(resourceName);
			return [
				[tagOf(resourceName, 'list'), Route.make(path, { search: addressFields(resource) })],
				...(create ? [[tagOf(resourceName, 'new'), Route.make(`${path}/new`)] as const] : []),
				[tagOf(resourceName, 'record'), Route.make(`${path}/:id`, id)],
				...(update
					? [[tagOf(resourceName, 'edit'), Route.make(`${path}/:id/edit`, id)] as const]
					: [])
			];
		})
	);
	return Route.union({
		...pages,
		'/home': Route.make('/'),
		'/sign-out': Route.make('/sign-out'),
		'/not-found': Route.make('/*')
	}) as unknown as Route.Union<ListRoutes<P['resources']>>;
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
}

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
