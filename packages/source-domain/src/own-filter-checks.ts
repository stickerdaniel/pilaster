import {
	ADDRESS_PARTS,
	CALENDAR_PARTS,
	refuse,
	repeatedIn,
	type FieldOf,
	type Mistake,
	type NarrowedLens,
	type OwnFilter,
	type RecordSchema
} from '#repo/core/internal';
import type { LensOver } from './lens.ts';
import { originOf, type From } from './origin.ts';
import { ownAmong, type FilterOver, type NameOfFilter } from './own-filter.ts';

const TAKEN = [...ADDRESS_PARTS, ...CALENDAR_PARTS] as const;

const takenMistake = <Name extends string, Resource extends string, Taken extends string>(
	name: Name,
	resource: Resource,
	taken: Taken
) => `The filter ${name} of ${resource} is named like ${taken}. Give it another name` as const;

const emptyMistake = <Name extends string, Resource extends string>(
	name: Name,
	resource: Resource
) => `The filter ${name} of ${resource} has no choice` as const;

const openMistake = <Name extends string, Resource extends string>(
	name: Name,
	resource: Resource
) =>
	`${resource} counts as open by ${name}, a filter with a condition of its own. open takes the fields with a filter, so name the field that says it` as const;

const lacksMistake = <Lens extends string, Name extends string, Resource extends string>(
	lens: Lens,
	name: Name,
	resource: Resource
) =>
	`The lens ${lens} filters by ${name}, and ${resource} has no such filter. Add it to filters of ${resource}` as const;

type Own<F> = Extract<F, OwnFilter>;

type WrongFilter<F, S extends RecordSchema, Resource extends string> = F extends {
	readonly filterName: infer Name extends string;
	readonly choices: infer Choices;
}
	? Name extends FieldOf<S>
		? Mistake<ReturnType<typeof takenMistake<Name, Resource, 'a field'>>>
		: Name extends (typeof TAKEN)[number]
			? Mistake<ReturnType<typeof takenMistake<Name, Resource, 'a part of the address'>>>
			: [keyof Choices] extends [never]
				? Mistake<ReturnType<typeof emptyMistake<Name, Resource>>>
				: never
	: never;

export type FiltersFit<F, S extends RecordSchema, Resource extends string> = [
	WrongFilter<Own<F>, S, Resource>
] extends [never]
	? unknown
	: WrongFilter<Own<F>, S, Resource>;

export type OpenByFields<F, Resource extends string> = {
	readonly [Name in NameOfFilter<Own<F>>]?: Mistake<ReturnType<typeof openMistake<Name, Resource>>>;
};

export type FiltersHeld<L, F, Resource extends string> = L extends {
	readonly lensId: infer Lens extends string;
	readonly asks: ReadonlyArray<{ readonly filterName: infer Asked extends string }>;
}
	? string extends Asked
		? unknown
		: [Exclude<Asked, NameOfFilter<Own<F>>>] extends [never]
			? unknown
			: Mistake<
					ReturnType<typeof lacksMistake<Lens, Exclude<Asked, NameOfFilter<Own<F>>>, Resource>>
				>
	: unknown;

const checkDeclared = (whose: string, filters: readonly OwnFilter[]) => {
	if (filters.some(({ kind }) => kind !== 'Filter'))
		refuse(
			`A filter of ${whose} is no filter. A spread copies nothing from a class, so declare it with Records.Filter`
		);
};

export const checkOwnFilters = (
	resourceName: string,
	{
		from,
		filters = [],
		filterGroups = {},
		open = {},
		lenses
	}: {
		readonly from: From;
		readonly filters?: ReadonlyArray<string | FilterOver<RecordSchema>> | undefined;
		readonly filterGroups?: object | undefined;
		readonly open?: object | undefined;
		readonly lenses: readonly NarrowedLens[];
	}
) => {
	const own = ownAmong(filters);
	const { aggregate } = originOf(from);
	checkDeclared(resourceName, own);
	for (const filter of own) {
		const { filterName: name, choices } = filter;
		const taken =
			(Object.hasOwn(from.schema.fields, name) && 'a field') ||
			(TAKEN.some((part) => part === name) && 'a part of the address') ||
			(Object.hasOwn(filterGroups, name) && 'a group');
		if (taken) refuse(takenMistake(name, resourceName, taken));
		const { aggregate: other } = originOf(filter.from);
		if (other !== aggregate)
			refuse(
				`The filter ${name} shows records of ${other.aggregateName}, and ${resourceName} those of ${aggregate.aggregateName}. Add the filter to the resource of ${other.aggregateName}`
			);
		if (Object.keys(choices).length === 0) refuse(emptyMistake(name, resourceName));
		if (Object.hasOwn(open, name)) refuse(openMistake(name, resourceName));
	}
	const twice = repeatedIn(own.map(({ filterName }) => filterName));
	if (twice) refuse(`Two filters of ${resourceName} are named ${twice}`);
	for (const { lensId, asks = [] } of lenses as ReadonlyArray<Partial<LensOver<RecordSchema>>>) {
		if (lensId === undefined) continue;
		checkDeclared(lensId, asks);
		const lacked = asks.find((asked) => !own.some((filter) => filter === asked));
		if (lacked) refuse(lacksMistake(lensId, lacked.filterName, resourceName));
	}
};
