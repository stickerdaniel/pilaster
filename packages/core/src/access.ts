import * as Schema from 'effect/Schema';
import type { FieldOf, RecordOf, RecordSchema } from './record.ts';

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
