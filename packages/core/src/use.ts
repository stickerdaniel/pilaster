import type { RecordSchema } from './record.ts';

export interface Condition {
	readonly while: Readonly<Record<string, readonly unknown[]>>;
	readonly needed?: true;
}
export type Conditions = Readonly<Record<string, Condition>>;

export interface Use {
	readonly when: Conditions;
}

const NOTHING: Use = { when: {} };
const kept = new WeakMap<RecordSchema, Use>();

export const keepUse = <S extends RecordSchema>(record: S, use: Use): S => {
	kept.set(record, use);
	return record;
};

export const useIn = (record: RecordSchema): Use => kept.get(record) ?? NOTHING;
