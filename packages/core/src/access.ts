import * as Schema from 'effect/Schema';
import { everyValueOf } from './field.ts';
import type { FieldOf, RecordOf, RecordSchema } from './record.ts';
import type { AnyResource } from './resource.ts';

export const Access = Schema.Literals(['hidden', 'readOnly', 'open']);
export type Access = typeof Access.Type;

export interface Viewed<Person, Values> {
	readonly person: Person;
	readonly values: Partial<Values>;
}

export type Rule<Person, Values> = {
	rule(viewed: Viewed<Person, Values>): Access;
}['rule'];

interface WithRules<Person, S extends RecordSchema> {
	readonly schema: S;
	readonly access: { readonly [field in string]?: Rule<Person, RecordOf<S>> };
}

export const strictest = (among: readonly Access[]): Access =>
	Access.literals.find((access) => among.includes(access)) ?? 'open';

export const accessOf = <Person, S extends RecordSchema>(
	{ access }: WithRules<Person, S>,
	field: FieldOf<S>,
	viewed: Viewed<Person, RecordOf<S>>
): Access => access[field]?.(viewed) ?? 'open';

const answersOver = (
	resource: AnyResource,
	field: string,
	person: unknown,
	possibleFor: (name: string) => readonly unknown[] | undefined = (name) =>
		everyValueOf(resource.schema.fields[name]),
	known: ReadonlyMap<string, unknown> = new Map()
): readonly Access[] => {
	const rule = resource.access[field] as Rule<unknown, object> | undefined;
	const asked: string[] = [];
	const stopAt = (name: string | symbol): never => {
		asked.push(String(name));
		throw new Error('the rule asks for a value of the record');
	};
	const values = new Proxy(
		{},
		{
			get: (_, name) => (known.has(String(name)) ? known.get(String(name)) : stopAt(name)),
			has: (_, name) => stopAt(name),
			getOwnPropertyDescriptor: (_, name) => stopAt(name),
			ownKeys: () => stopAt('')
		}
	);
	let answer: Access = 'open';
	try {
		answer = rule?.({ person, values }) ?? answer;
	} catch (failure) {
		if (asked.length === 0) throw failure;
	}
	const [name] = asked;
	if (name === undefined) return [answer];
	const possible = known.has(name) ? undefined : possibleFor(name);
	if (!possible) return Access.literals;
	return possible.flatMap((value) =>
		answersOver(resource, field, person, possibleFor, new Map([...known, [name, value]]))
	);
};

export const answersAfter = (
	resource: AnyResource,
	field: string,
	{ person, values }: Viewed<unknown, Readonly<Record<string, unknown>>>,
	typed: readonly string[]
) =>
	answersOver(resource, field, person, (name) => {
		if (!typed.includes(name)) return [values[name]];
		const possible = everyValueOf(resource.schema.fields[name]);
		return possible && [...possible, values[name]];
	});

export const mayHide = (resource: AnyResource, person: unknown) => (field: string) =>
	answersOver(resource, field, person).includes('hidden');

export const seenBy = <R extends AnyResource>(resource: R, person: unknown): R => {
	const mayAskBy = (field: string) => !mayHide(resource, person)(field);
	const { list, search, filters, sorts } = resource;
	return Object.assign(Object.create(resource), {
		list: list.filter((field) =>
			answersOver(resource, field, person).some((answer) => answer !== 'hidden')
		),
		search: search.filter(mayAskBy),
		filters: filters.filter(mayAskBy),
		sorts: sorts.filter(mayAskBy)
	});
};

export const hiddenIn = (
	resource: AnyResource,
	person: unknown,
	asked: {
		readonly search?: string;
		readonly filters: object;
		readonly sort?: { readonly by: string };
	}
) => {
	const isHidden = mayHide(resource, person);
	const filtered = Object.entries(asked.filters).flatMap(([field, value]) =>
		value === undefined || value === null ? [] : [field]
	);
	const searched = asked.search?.trim() && resource.search.every(isHidden) ? resource.search : [];
	return [...filtered, ...(asked.sort ? [asked.sort.by] : []), ...searched].find(isHidden);
};
