import type * as Domain from '@alchemy.run/domain';
import {
	declare,
	wordsOf,
	type AnyAction,
	type FieldOf,
	type LensAsked,
	type ListOf,
	type NarrowedLens,
	type RecordSchema,
	type Right
} from '#repo/core/internal';
import type { From } from './origin.ts';

export interface LensOver<S extends RecordSchema> extends NarrowedLens {
	readonly from: From & { readonly schema: S };
}

export interface DeclaredLens<Name extends string, S extends RecordSchema> extends LensOver<S> {
	new (_: never): object;
	readonly lensId: Name;
}

export const lensWith =
	<Person>() =>
	<const Name extends string, const O extends From>(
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
			readonly filters?: ReadonlyArray<FieldOf<O['schema']>>;
			readonly actions?: ReadonlyArray<AnyAction & { readonly on: O['schema'] | undefined }>;
			readonly waits?: boolean;
		}
	): DeclaredLens<Name, O['schema']> =>
		declare({
			title: wordsOf(lensId),
			filters: [],
			waits: false,
			...options,
			kind: 'Lens' as const,
			lensId
		}) as unknown as DeclaredLens<Name, O['schema']>;
