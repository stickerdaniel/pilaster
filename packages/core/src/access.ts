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

interface Answers {
	readonly hides: boolean;
	readonly shows: boolean;
}

const answersOver = (
	{ schema, access }: AnyResource,
	field: string,
	person: unknown,
	known: ReadonlyMap<string, unknown> = new Map()
): Answers => {
	const rule = access[field] as Rule<unknown, object> | undefined;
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
	let hides = false;
	try {
		hides = rule?.({ person, values }) === 'hidden';
	} catch (failure) {
		if (asked.length === 0) throw failure;
	}
	const [name] = asked;
	if (name === undefined) return { hides, shows: !hides };
	const possible = known.has(name) ? undefined : everyValueOf(schema.fields[name]);
	if (!possible) return { hides: true, shows: true };
	const answers = possible.map((value) =>
		answersOver(
			{ schema, access } as AnyResource,
			field,
			person,
			new Map([...known, [name, value]])
		)
	);
	return {
		hides: answers.some(({ hides }) => hides),
		shows: answers.some(({ shows }) => shows)
	};
};

export const hidesFromAll = (resource: AnyResource, field: string) => {
	let asksForPerson = false;
	const stop = () => {
		asksForPerson = true;
		throw new Error('the rule asks for the person');
	};
	const person = new Proxy(
		{},
		{ get: stop, has: stop, getOwnPropertyDescriptor: stop, ownKeys: stop }
	);
	try {
		return !answersOver(resource, field, person).shows && !asksForPerson;
	} catch {
		return false;
	}
};

export const mayHide = (resource: AnyResource, person: unknown) => (field: string) =>
	answersOver(resource, field, person).hides;

export const seenBy = <R extends AnyResource>(resource: R, person: unknown): R => {
	const mayAskBy = (field: string) => !mayHide(resource, person)(field);
	const { list, search, filters, sorts } = resource;
	return Object.assign(Object.create(resource), {
		list: list.filter((field) => answersOver(resource, field, person).shows),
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
