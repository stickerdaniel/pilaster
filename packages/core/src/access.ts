import * as Schema from 'effect/Schema';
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

export const accessOf = <Person, S extends RecordSchema>(
	{ access }: WithRules<Person, S>,
	field: FieldOf<S>,
	viewed: Viewed<Person, RecordOf<S>>
): Access => access[field]?.(viewed) ?? 'open';

const isHiddenFrom = (resource: AnyResource, person: unknown) => (field: string) =>
	accessOf(resource as never, field as never, { person, values: {} } as never) === 'hidden';

export const seenBy = <R extends AnyResource>(resource: R, person: unknown): R => {
	const isHidden = isHiddenFrom(resource, person);
	const [list, filters, sorts] = [resource.list, resource.filters, resource.sorts].map((fields) =>
		fields.filter((field) => !isHidden(field))
	);
	return Object.assign(Object.create(resource), {
		list,
		filters,
		sorts: sorts?.length ? sorts : ['id']
	});
};

export const hiddenIn = (
	resource: AnyResource,
	person: unknown,
	asked: { readonly filters: object; readonly sort?: { readonly by: string } }
) => {
	const filtered = Object.entries(asked.filters).flatMap(([field, value]) =>
		value === undefined || value === null ? [] : [field]
	);
	return [...filtered, ...(asked.sort ? [asked.sort.by] : [])].find(isHiddenFrom(resource, person));
};
