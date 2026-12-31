import type * as Domain from '@alchemy.run/domain';
import {
	declare,
	wordsOf,
	type AnyAction,
	type FieldOf,
	type LensAsked,
	type ListOf,
	type NarrowedLens,
	type OwnFilter,
	type RecordSchema,
	type Right
} from '#repo/core/internal';
import type { From } from './origin.ts';
import { nameOfFilter, ownAmong, type FilterIn, type NameOfFilter } from './own-filter.ts';

export interface LensOver<S extends RecordSchema> extends NarrowedLens {
	readonly from: From & { readonly schema: S };
	readonly asks: readonly OwnFilter[];
}

export interface DeclaredLens<
	Name extends string,
	S extends RecordSchema,
	Asks extends string = never
> extends LensOver<S> {
	new (_: never): object;
	readonly lensId: Name;
	readonly asks: ReadonlyArray<OwnFilter & { readonly filterName: Asks }>;
}

export const lensWith =
	<Person>() =>
	<const Name extends string, const O extends From, F extends FilterIn<O['schema']> = never>(
		lensId: Name,
		options: {
			readonly from: O;
			readonly title?: string;
			readonly help?: string;
			readonly right?: Right;
			readonly where: (
				asked: LensAsked<Person>
			) => Domain.Filter<Omit<O['schema']['Type'], ListOf<O['schema']>>>;
			readonly list?: ReadonlyArray<FieldOf<O['schema']>>;
			readonly sort?: { readonly by: FieldOf<O['schema']>; readonly descending?: boolean };
			readonly filters?: readonly F[];
			readonly actions?: ReadonlyArray<AnyAction & { readonly on: O['schema'] | undefined }>;
			readonly waits?: boolean;
		}
	): DeclaredLens<Name, O['schema'], NameOfFilter<Extract<F, OwnFilter>>> =>
		declare({
			title: wordsOf(lensId),
			waits: false,
			...options,
			filters: (options.filters ?? []).map(nameOfFilter),
			asks: ownAmong(options.filters ?? []),
			kind: 'Lens' as const,
			lensId
		}) as unknown as DeclaredLens<Name, O['schema'], NameOfFilter<Extract<F, OwnFilter>>>;
