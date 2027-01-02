import * as Schema from 'effect/Schema';
import { acceptsNull, hasDefault } from './ast.ts';
import { emptyValueOf } from './field.ts';
import type { RecordSchema } from './record.ts';
import type { Sole } from './unique.ts';

export interface Condition {
	readonly while: Readonly<Record<string, readonly unknown[]>>;
	readonly needed?: true;
	readonly else?: unknown;
}
export type Conditions = Readonly<Record<string, Condition>>;
export type Copies = Readonly<Record<string, string>>;

export interface Use {
	readonly when: Conditions;
	readonly derives: Copies;
	readonly unique?: readonly Sole[];
}

const NOTHING: Use = { when: {}, derives: {} };
const kept = new WeakMap<RecordSchema, Use>();

export const keepUse = <S extends RecordSchema>(record: S, use: Use): S => {
	kept.set(record, use);
	return record;
};

export const useIn = (record: RecordSchema): Use => kept.get(record) ?? NOTHING;

export const copiedFrom = (
	record: RecordSchema,
	field: string
): readonly [reference: string, other: string] | undefined => {
	const path = useIn(record).derives[field];
	if (path === undefined) return undefined;
	const [reference = '', other = ''] = path.split('.');
	return [reference, other];
};

export const isFilledIn = (field: Schema.Constraint) => acceptsNull(field) || hasDefault(field);

export const isNeededInUse = (field: Schema.Constraint, condition: Condition | undefined) =>
	!isFilledIn(field) && condition !== undefined && 'else' in condition;

export const unusedValueOf = (record: RecordSchema, field: string): unknown => {
	const condition = useIn(record).when[field];
	return condition && 'else' in condition
		? condition.else
		: emptyValueOf(record.fields[field] ?? Schema.Never);
};
