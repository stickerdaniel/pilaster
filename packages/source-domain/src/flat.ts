import * as Schema from 'effect/Schema';
import * as SchemaAST from 'effect/SchemaAST';
import type { UnionToIntersection } from 'effect/Types';
import { acceptsNull, refuse, type Mistake, type RecordSchema } from '#repo/core';

const KEPT = {
	revision: Schema.Int,
	archived: Schema.Boolean.annotate({ admin: { as: 'archived' } })
};
type Kept = typeof KEPT;

const keptMistake = <F extends string>(field: F) =>
	`The aggregate keeps the field ${field} itself, so leave it out of the schema or give yours another name` as const;

const nestedMistake = <F extends string>(field: F) =>
	`The field ${field} holds more than one plain value. Records.Aggregate takes texts, numbers, booleans, choices and references, each also as NullOr. Declare an aggregate with other fields by hand` as const;

type KindOf<Value> = Value extends string
	? 'text'
	: Value extends number
		? 'number'
		: Value extends boolean
			? 'boolean'
			: Value extends null
				? never
				: 'other';

type IsPlain<Kind> = [Kind] extends [never]
	? false
	: [Extract<Kind, 'other'>] extends [never]
		? [Kind] extends [UnionToIntersection<Kind>]
			? true
			: false
		: false;

type Nested<Type> = {
	[F in keyof Type]-?: IsPlain<KindOf<Type[F]>> extends true ? never : F & string;
}[keyof Type];

export type Flat<S extends RecordSchema> = [Extract<keyof S['fields'], keyof Kept>] extends [never]
	? [Nested<S['Type']>] extends [never]
		? unknown
		: Mistake<ReturnType<typeof nestedMistake<Nested<S['Type']>>>>
	: Mistake<ReturnType<typeof keptMistake<Extract<keyof S['fields'], keyof Kept>>>>;

const kindsIn = (ast: SchemaAST.AST): readonly string[] => {
	if (SchemaAST.isOptional(ast)) return ['other'];
	if (SchemaAST.isUnion(ast)) return ast.types.flatMap(kindsIn);
	if (SchemaAST.isLiteral(ast)) return [typeof ast.literal];
	if (SchemaAST.isEnum(ast)) return ast.enums.map(([, value]) => typeof value);
	if (SchemaAST.isString(ast) || SchemaAST.isTemplateLiteral(ast)) return ['string'];
	if (SchemaAST.isNumber(ast)) return ['number'];
	if (SchemaAST.isBoolean(ast)) return ['boolean'];
	return SchemaAST.isNull(ast) ? [] : ['other'];
};

const isPlain = (schema: Schema.Constraint) => {
	const [kind, ...others] = new Set(kindsIn(Schema.toType(schema).ast));
	return (
		kind !== undefined && others.length === 0 && ['string', 'number', 'boolean'].includes(kind)
	);
};

const checkFlat = ({ fields }: RecordSchema) => {
	for (const [field, schema] of Object.entries(fields)) {
		if (field in KEPT) refuse(keptMistake(field));
		if (!isPlain(schema)) refuse(nestedMistake(field));
	}
};

export type Recorded<S extends RecordSchema> = Schema.Struct<
	{ readonly [F in Exclude<keyof S['fields'], keyof Kept>]: S['fields'][F] } & Kept
> &
	RecordSchema;

const recorded = new WeakMap<RecordSchema, RecordSchema>();

export const recordOf = <S extends RecordSchema>(schema: S & Flat<S>): Recorded<S> => {
	const known = recorded.get(schema);
	if (known) return known as Recorded<S>;
	checkFlat(schema);
	const record = Schema.Struct({ ...schema.fields, ...KEPT }) as unknown as Recorded<S>;
	recorded.set(schema, record);
	return record;
};

export const Actor = Schema.Struct({ id: Schema.String, name: Schema.String });
export type Actor = typeof Actor.Type;

export const snapshotOf = <S extends RecordSchema>(schema: S & Flat<S>) => ({
	record: recordOf<S>(schema),
	by: Actor
});

export type Inputs<S extends RecordSchema> = {
	readonly [F in Exclude<keyof S['fields'], 'id'>]: null extends S['fields'][F]['Type']
		? Schema.optionalKey<S['fields'][F]>
		: S['fields'][F];
};

export type Changes<S extends RecordSchema> = {
	readonly [F in Exclude<keyof S['fields'], 'id'>]: Schema.optionalKey<S['fields'][F]>;
};

const mapFields = (
	{ fields }: RecordSchema,
	change: (schema: Schema.Constraint) => Schema.Constraint
) =>
	Object.fromEntries(
		Object.entries(fields).flatMap(([field, schema]) =>
			field === 'id' ? [] : [[field, change(schema)]]
		)
	);

export const inputsOf = <S extends RecordSchema>(schema: S) =>
	mapFields(schema, (field) =>
		acceptsNull(field) ? Schema.optionalKey(field) : field
	) as unknown as Inputs<S>;

export const changesOf = <S extends RecordSchema>(schema: S) =>
	mapFields(schema, Schema.optionalKey) as unknown as Changes<S>;
