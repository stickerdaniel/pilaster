import type * as Schema from 'effect/Schema';

export interface RecordSchema extends Schema.Constraint {
	readonly fields: Schema.Struct.Fields;
	readonly Type: { readonly id: string };
}

export type RecordOf<S> = S extends RecordSchema ? S['Type'] : undefined;

export type FieldOf<S> = S extends RecordSchema
	? Extract<keyof S['fields'] & keyof S['Type'], string>
	: never;

export interface RefersTo<S extends RecordSchema> {
	readonly '~admin/RefersTo': S;
}

export type TargetOf<Field> =
	Field extends RefersTo<infer S>
		? S
		: Field extends
					| { readonly members: ReadonlyArray<infer Inner> }
					| { readonly to: infer Inner }
					| { readonly schema: infer Inner }
					| { readonly Type: readonly unknown[]; readonly value: infer Inner }
			? TargetOf<Inner>
			: never;

type Same<A, B> = [A, B] extends [B, A] ? true : false;

export type ReferenceOf<S, Target = RecordSchema> = S extends RecordSchema
	? {
			[Field in FieldOf<S>]: [TargetOf<S['fields'][Field]>] extends [never]
				? never
				: RecordSchema extends Target | TargetOf<S['fields'][Field]>
					? Field
					: Same<TargetOf<S['fields'][Field]>, Target> extends true
						? Field
						: never;
		}[FieldOf<S>]
	: never;

export type ListedIn<S, Field> = Field extends ReferenceOf<S> & keyof RecordOf<S>
	? Extract<RecordOf<S>[Field], readonly unknown[]>
	: never;

export type Label<S> = (field: FieldOf<S>) => string;
