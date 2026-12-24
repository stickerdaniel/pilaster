import type * as Schema from 'effect/Schema';

export interface RecordSchema extends Schema.Constraint {
	readonly fields: Schema.Struct.Fields;
	readonly Type: { readonly id: string };
}

export type RecordOf<S> = S extends RecordSchema ? S['Type'] : undefined;

export type FieldOf<S> = S extends RecordSchema
	? Extract<keyof S['fields'] & keyof S['Type'], string>
	: never;

export type Label<S> = (field: FieldOf<S>) => string;
