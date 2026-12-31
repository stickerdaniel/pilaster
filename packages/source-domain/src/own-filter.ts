import type * as Domain from '@alchemy.run/domain';
import type * as Schema from 'effect/Schema';
import {
	declare,
	wordsOf,
	type FieldOf,
	type LensAsked,
	type ListOf,
	type OwnChoice,
	type OwnFilter,
	type RecordSchema
} from '#repo/core/internal';
import type { From } from './origin.ts';

export interface FilterOver<S extends RecordSchema> extends OwnFilter {
	readonly from: From & { readonly schema: S };
}

export interface DeclaredFilter<
	Name extends string,
	S extends RecordSchema,
	Choices extends string
> extends FilterOver<S> {
	new (_: never): object;
	readonly filterName: Name;
	readonly choices: { readonly [Choice in Choices]: OwnChoice };
}

export type FilterIn<S extends RecordSchema> = FieldOf<S> | FilterOver<S>;

export type NameOfFilter<F> = F extends OwnFilter ? F['filterName'] : Extract<F, string>;

export type ChoicesIn<F> = {
	readonly [Own in Extract<F, OwnFilter> as Own['filterName']]: Schema.Codec<
		keyof Own['choices'] & string
	>;
};

export const filterWith =
	<Person>() =>
	<const Name extends string, const O extends From, const Choices extends string>(
		filterName: Name,
		options: {
			readonly from: O;
			readonly title?: string;
			readonly choices: {
				readonly [Choice in Choices]: {
					readonly title: string;
					readonly where: (
						asked: LensAsked<Person>
					) => Domain.Filter<Omit<O['schema']['Type'], ListOf<O['schema']>>>;
				};
			};
		}
	): DeclaredFilter<Name, O['schema'], Choices> =>
		declare({
			title: wordsOf(filterName),
			...options,
			kind: 'Filter' as const,
			filterName
		}) as unknown as DeclaredFilter<Name, O['schema'], Choices>;

export const nameOfFilter = (filter: string | OwnFilter) =>
	typeof filter === 'string' ? filter : filter.filterName;

export const ownAmong = <Own extends OwnFilter>(filters: ReadonlyArray<string | Own>) =>
	filters.filter((filter): filter is Own => typeof filter !== 'string');
