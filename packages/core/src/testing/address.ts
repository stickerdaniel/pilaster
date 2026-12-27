import * as Option from 'effect/Option';
import { Route } from 'effect/ui';
import { addressFields, type Address } from '../address.ts';
import type { AnyResource } from '../resource.ts';

const routesTo = (resource: AnyResource) =>
	Route.union({ List: Route.make('/list', { search: addressFields(resource) }) });

export const readAddress = <R extends AnyResource>(resource: R, query: string) =>
	Option.getOrThrow(routesTo(resource).parse(`/list?${query}`)).search as Address<R>;

export const writeAddress = <R extends AnyResource>(resource: R, address: Address<R>) =>
	routesTo(resource).print({ _tag: 'List', params: {}, search: address }).split('?')[1] ?? '';
