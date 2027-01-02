import * as Schema from 'effect/Schema';
import { inputsOf } from './action.ts';
import { emptyValueOf, everyValueOf, unsetOf, type Field } from './field.ts';
import type { FieldOf, RecordOf, RecordSchema } from './record.ts';
import { LIST_PLACE, listsOf, ownFilterIn, type AnyResource } from './resource.ts';
import type { Right } from './right.ts';

export const Access = Schema.Literals(['hidden', 'readOnly', 'open']);
export type Access = typeof Access.Type;

export interface Viewed<Person, Values> {
	readonly person: Person;
	readonly values: Partial<Values>;
}

export type Condition<Person, Values> = {
	condition(viewed: Viewed<Person, Values>): boolean;
}['condition'];

export interface Rule<Person, Values> {
	readonly hidden?: Condition<Person, Values>;
	readonly readOnly?: Condition<Person, Values>;
}

export type PersonOf<R extends AnyResource> = Parameters<
	NonNullable<NonNullable<R['access'][string]>['hidden']>
>[0]['person'];

interface WithRules<Person, S extends RecordSchema> {
	readonly schema: S;
	readonly access: { readonly [field in string]?: Rule<Person, RecordOf<S>> };
}

export const strictest = (among: readonly Access[]): Access =>
	Access.literals.find((access) => among.includes(access)) ?? 'open';

export const hides = <Person, S extends RecordSchema>(
	{ access }: WithRules<Person, S>,
	field: FieldOf<S>,
	viewed: Viewed<Person, RecordOf<S>>
): boolean => Boolean(access[field]?.hidden?.(viewed));

export const accessOf = <Person, S extends RecordSchema>(
	ruled: WithRules<Person, S>,
	field: FieldOf<S>,
	viewed: Viewed<Person, RecordOf<S>>
): Access => {
	if (hides(ruled, field, viewed)) return 'hidden';
	return ruled.access[field]?.readOnly?.(viewed) ? 'readOnly' : 'open';
};

interface Answered {
	readonly record: object;
	readonly withheld?: readonly string[] | undefined;
	readonly locked?: readonly string[] | undefined;
}

export const accessAfter = (
	resource: AnyResource,
	field: string,
	{ person, values }: Viewed<unknown, object>,
	{ record, withheld = [], locked }: Answered
): Access => {
	if (withheld.includes(field)) return 'hidden';
	const [before, after] = [record, values].map((values) =>
		accessOf(resource, field as FieldOf<RecordSchema>, { person, values } as Viewed<never, never>)
	) as [Access, Access];
	const answered = locked?.includes(field) ? 'readOnly' : 'open';
	const readsMore = locked !== undefined && withheld.length > 0;
	return readsMore && before === after ? answered : strictest([after, answered]);
};

const answersOver = <Answer>(
	resource: AnyResource,
	person: unknown,
	ask: (viewed: Viewed<never, never>) => Answer,
	every: readonly Answer[],
	possibleFor: (name: string) => readonly unknown[] | undefined = (name) =>
		everyValueOf(resource.schema.fields[name]),
	known: ReadonlyMap<string, unknown> = new Map()
): readonly Answer[] => {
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
	let answers: readonly Answer[] = [];
	try {
		answers = [ask({ person, values } as Viewed<never, never>)];
	} catch (failure) {
		if (asked.length === 0) throw failure;
	}
	const [name] = asked;
	if (name === undefined) return answers;
	const possible = known.has(name) ? undefined : possibleFor(name);
	if (!possible) return every;
	return possible.flatMap((value) =>
		answersOver(resource, person, ask, every, possibleFor, new Map([...known, [name, value]]))
	);
};

const hidingOver = (resource: AnyResource, person: unknown, field: string) => {
	const hidden = resource.access[field]?.hidden;
	return hidden
		? answersOver(resource, person, (viewed) => Boolean(hidden(viewed)), [true, false])
		: [false];
};

export const answersAfter = (
	resource: AnyResource,
	field: string,
	{ person, values }: Viewed<unknown, Readonly<Record<string, unknown>>>,
	typed: readonly string[]
) =>
	answersOver(
		resource,
		person,
		(viewed) => accessOf(resource, field as FieldOf<RecordSchema>, viewed),
		Access.literals,
		(name) => {
			if (!typed.includes(name)) return [values[name]];
			const possible = everyValueOf(resource.schema.fields[name]);
			return possible && [...possible, values[name]];
		}
	);

export const mayHide = (resource: AnyResource, person: unknown) => (field: string) =>
	ownFilterIn(resource, field) !== undefined ||
	hidingOver(
		resource,
		person,
		field === LIST_PLACE ? (resource.ordered?.within ?? field) : field
	).includes(true);

export const mayShow = (resource: AnyResource, person: unknown) => (field: string) =>
	hidingOver(resource, person, field).includes(false);

export const staysClosed = (resource: AnyResource, person: unknown, field: string) =>
	!answersOver(
		resource,
		person,
		(viewed) => accessOf(resource, field as FieldOf<RecordSchema>, viewed),
		Access.literals,
		(name) => {
			const schema = resource.schema.fields[name];
			const possible = everyValueOf(schema);
			return schema && possible && name === field ? [unsetOf(schema), ...possible] : possible;
		}
	).includes('open');

const needsTyping = ({ optional, initial, schema }: Field) =>
	!optional &&
	initial === undefined &&
	[undefined, ''].includes(emptyValueOf(schema) as string | undefined);

export const mayCreate = (
	resource: AnyResource,
	person: unknown,
	holds: (right: Right) => boolean
): boolean => {
	const { create, schema } = resource;
	return (
		create !== undefined &&
		holds(create.right) &&
		!inputsOf(create, schema).some(
			(input) =>
				(input.texts.length > 0 ? input.texts : [input]).some(needsTyping) &&
				staysClosed(resource, person, input.id)
		)
	);
};

export const seenBy = <R extends AnyResource>(
	resource: R,
	person: unknown,
	isClosed = mayHide(resource, person)
): R => {
	const mayAskBy = (field: string) => !mayHide(resource, person)(field);
	const { list, search, filters, sorts } = resource;
	return Object.assign(Object.create(resource), {
		list: list.filter(mayShow(resource, person)),
		search: search.filter(mayAskBy),
		filters: filters.filter((name) => !isClosed(name)),
		sorts: sorts.filter(mayAskBy)
	});
};

export const calendarFor = (resource: AnyResource, person: unknown) => {
	const { calendar } = resource;
	const stands = calendar && [...calendar.asks, ...(calendar.beside ? [calendar.beside] : [])];
	return stands?.some(mayHide(resource, person)) ? undefined : calendar;
};

export const listsFor = (resource: AnyResource, person: unknown) =>
	listsOf(resource).filter(({ resource: other, through }) => !mayHide(other, person)(through));

export const hiddenIn = (
	resource: AnyResource,
	person: unknown,
	asked: {
		readonly search?: string;
		readonly filters: object;
		readonly sort?: { readonly by: string };
	},
	isHidden = mayHide(resource, person),
	isClosed = isHidden
) => {
	const filtered = Object.entries(asked.filters).flatMap(([field, values]) =>
		values === undefined ? [] : [field]
	);
	const searched = asked.search?.trim() && resource.search.every(isHidden) ? resource.search : [];
	return (
		filtered.find(isClosed) ?? [...(asked.sort ? [asked.sort.by] : []), ...searched].find(isHidden)
	);
};
