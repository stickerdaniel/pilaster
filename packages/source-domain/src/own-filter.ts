import type * as Schema from 'effect/Schema';
import {
	declare,
	wordsOf,
	type FieldOf,
	type LensAsked,
	type OwnChoice,
	type OwnFilter,
	type RecordSchema
} from '#repo/core/internal';
import type { From } from './origin.ts';
import { othersFrom, type Has, type HasFits, type Throughs, type WhereWith } from './others.ts';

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
	<
		const Name extends string,
		const O extends From,
		const Choices extends string,
		Of = Record<never, never>,
		const Through extends { readonly [name in string]: string } = Record<never, never>
	>(
		filterName: Name,
		options: {
			readonly from: O;
			readonly title?: string;
			readonly has?: Has<Of, Person> & Throughs<Through> & NoInfer<HasFits<Of, Through, O, Name>>;
			readonly choices: {
				readonly [Choice in Choices]: {
					readonly title: string;
					readonly where: (asked: LensAsked<Person>) => WhereWith<O['schema'], NoInfer<Of>>;
				};
			};
		}
	): DeclaredFilter<Name, O['schema'], Choices> =>
		declare({
			title: wordsOf(filterName),
			...options,
			has: othersFrom(filterName, options.from, options.has),
			kind: 'Filter' as const,
			filterName
		}) as unknown as DeclaredFilter<Name, O['schema'], Choices>;

export const nameOfFilter = (filter: string | OwnFilter) =>
	typeof filter === 'string' ? filter : filter.filterName;

export const ownAmong = <Own extends OwnFilter>(filters: ReadonlyArray<string | Own>) =>
	filters.filter((filter): filter is Own => typeof filter !== 'string');
