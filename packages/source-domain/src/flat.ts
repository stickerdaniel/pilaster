import * as Schema from 'effect/Schema';
import * as SchemaAST from 'effect/SchemaAST';
import * as Struct from 'effect/Struct';
import type { UnionToIntersection } from 'effect/Types';
import { ofAggregate, secretMistake, withMarks } from './secrets.ts';
import {
	CHECKED,
	acceptsNull,
	changesOf as changesIn,
	type ChangeIn,
	type Conditions,
	type Use,
	type CONSTRUCTED,
	defaultMistake,
	fileIn,
	hasDefault,
	isFilledIn,
	isNeededInUse,
	holdsEntries,
	holdsReferences,
	initialOf,
	type IsAttachment,
	itemsOf,
	languagesMistake,
	limitOf,
	LIST_PLACE,
	type ListOfEntries,
	MOST_REFERENCES,
	type PartHeldIn,
	type PartIn,
	partsIn,
	partsOf,
	refuse,
	seenIn,
	declaredIn,
	storedIn,
	textsOf,
	TIMES,
	type Times,
	unsetOf,
	type Mistake,
	type RecordSchema,
	secretIn,
	type SecretField,
	type SecretOf,
	type TextsOf
} from '#repo/core/internal';

export const KEPT = {
	revision: Schema.Int,
	archived: Schema.Boolean.annotate({ admin: { as: 'archived' } })
};
export type Kept = typeof KEPT;

const STAMPS = {
	...TIMES,
	archivedAt: Schema.optionalKey(Schema.Int.annotate({ admin: { kind: 'dateTime' } })),
	archivedBy: Schema.optionalKey(Schema.String)
};
type Stamps = typeof STAMPS;
type Own = keyof Kept | keyof Stamps;

export const isStamp = (field: string) =>
	Object.hasOwn(KEPT, field) || Object.hasOwn(STAMPS, field);

export const RESERVED = ['_tag', 'AND', 'OR', 'NOT'] as const;
type Reserved = (typeof RESERVED)[number] | keyof ObjectConstructor['prototype'];

const keptMistake = <F extends string>(field: F) =>
	`The aggregate keeps the field ${field} itself, so leave it out of the schema or give yours another name` as const;

const nestedMistake = <F extends string>(field: F) =>
	`The field ${field} holds more than Records.Aggregate can keep. It takes texts, numbers, booleans, choices, files, secrets, references and lists of texts or references, each also as NullOr. Declare an aggregate with other fields by hand` as const;

const missingMistake = <F extends string>(field: F) =>
	`The field ${field} can be missing from the record. Make it Schema.NullOr(...), so that it is empty instead` as const;

export const reservedMistake = <F extends string>(field: F) =>
	`The name ${field} already has a meaning in events, filters or JavaScript, so give the field another name` as const;

const changingMistake = <F extends string>(field: F) =>
	`The field ${field} has a schema that changes its value on the way. Use the schema of the value that you keep, such as Schema.Trimmed for Schema.Trim` as const;

const listedMistake = (field: string) =>
	`The field ${field} holds a list of references, and a person sees only those that they may see. So the list has to accept no record at all, and at most ${MOST_REFERENCES}. Leave a minimum out, and give Schema.isMaxLength no higher number`;

const ID_MISTAKE = 'The field id is the key of the record, so the schema needs it as a text';

type KindOf<Value> = Value extends string
	? 'text'
	: Value extends number
		? 'number'
		: Value extends boolean
			? 'boolean'
			: Value extends null
				? never
				: Value extends ReadonlyArray<infer Item>
					? [Item] extends [string]
						? 'texts'
						: 'other'
					: 'other';

type IsKeepable<Kind> = [Kind] extends [never]
	? false
	: [Extract<Kind, 'other'>] extends [never]
		? [Kind] extends [UnionToIntersection<Kind>]
			? true
			: false
		: false;

type Nested<S extends RecordSchema> = {
	[F in keyof S['Type']]-?: [
		| TextsOf<S['fields'][F & keyof S['fields']]>
		| PartHeldIn<S['fields'][F & keyof S['fields']]>
		| Extract<S['fields'][F & keyof S['fields']], ListOfEntries>
		| Extract<IsAttachment<S['fields'][F & keyof S['fields']]>, true>
		| Extract<IsAttachment<S['fields'][F & keyof S['fields']], SecretField>, true>
	] extends [never]
		? IsKeepable<KindOf<S['Type'][F]>> extends true
			? never
			: F & string
		: never;
}[keyof S['Type']];

type Missing<S extends RecordSchema> = {
	[F in keyof S['Type']]-?: undefined extends S['Type'][F] ? F & string : never;
}[keyof S['Type']];

type IsChanging<Field> = Field extends {
	readonly from: { readonly '~encoded.optionality': infer Optionality };
	readonly to: infer To;
}
	? Optionality extends 'required'
		? true
		: IsChanging<To>
	: Field extends { readonly Type: readonly unknown[]; readonly value: infer Item }
		? IsChanging<Item>
		: false;

type Changing<Fields> = {
	[F in keyof Fields]: IsChanging<Fields[F]> extends true ? F & string : never;
}[keyof Fields];

type Constructed<Fields> = {
	[F in keyof Fields]: Fields[F] extends { readonly '~type.constructor.default': 'with-default' }
		? F & string
		: never;
}[keyof Fields];

export type Flat<S extends RecordSchema> = [Extract<keyof S['fields'], Own>] extends [never]
	? [Extract<keyof S['fields'], Reserved>] extends [never]
		? [Missing<S>] extends [never]
			? [Nested<S>] extends [never]
				? [Changing<S['fields']>] extends [never]
					? [Constructed<S['fields']>] extends [never]
						? unknown
						: Mistake<`The field ${Constructed<S['fields']>} ${typeof CONSTRUCTED}`>
					: Mistake<ReturnType<typeof changingMistake<Changing<S['fields']>>>>
				: Mistake<ReturnType<typeof nestedMistake<Nested<S>>>>
			: Mistake<ReturnType<typeof missingMistake<Missing<S>>>>
		: Mistake<ReturnType<typeof reservedMistake<Extract<keyof S['fields'], Reserved>>>>
	: Mistake<ReturnType<typeof keptMistake<Extract<keyof S['fields'], Own>>>>;

const kindsOf = (ast: SchemaAST.AST): readonly string[] => {
	if (SchemaAST.isUnion(ast)) return ast.types.flatMap(kindsIn);
	if (SchemaAST.isLiteral(ast)) return [typeof ast.literal];
	if (SchemaAST.isEnum(ast)) return ast.enums.map(([, value]) => typeof value);
	if (SchemaAST.isString(ast) || SchemaAST.isTemplateLiteral(ast)) return ['string'];
	if (SchemaAST.isNumber(ast)) return ['number'];
	if (SchemaAST.isBoolean(ast)) return ['boolean'];
	if (SchemaAST.isUndefined(ast)) return ['undefined'];
	if (SchemaAST.isNull(ast)) return [];
	const items = itemsOf(ast);
	return [items.length > 0 && isAllText(items) ? 'texts' : 'other'];
};

const isAllText = (items: readonly SchemaAST.AST[]) =>
	items.every(
		(item) => kindsIn(item).every((kind) => kind === 'string') && !acceptsNull(Schema.make(item))
	);

const kindsIn = (ast: SchemaAST.AST): readonly string[] =>
	SchemaAST.isOptional(ast) ? ['undefined', ...kindsOf(ast)] : kindsOf(ast);

export const KINDS = ['string', 'number', 'boolean'] as const;
export type Kind = (typeof KINDS)[number];

const onlyOne = ([only, ...others]: readonly string[]) =>
	others.every((kind) => kind === only) ? only : undefined;

export const kindOf = (schema: Schema.Constraint) => {
	const only = onlyOne(kindsIn(Schema.toType(schema).ast).filter((kind) => kind !== 'undefined'));
	return KINDS.find((kind) => kind === only);
};

const KEPT_KINDS: ReadonlyArray<string | undefined> = [...KINDS, 'texts'];

const isKeepable = (schema: Schema.Constraint) =>
	KEPT_KINDS.includes(onlyOne(kindsIn(Schema.toType(schema).ast)));

const isChanging = ({ ast }: Schema.Constraint) =>
	[ast, ...itemsOf(ast)].some(({ encoding }) =>
		encoding?.some(({ to }) => !SchemaAST.isOptional(to))
	);

const canBeMissing = (schema: Schema.Constraint) => {
	const { ast } = Schema.toType(schema);
	return SchemaAST.isOptional(ast) || Schema.is(Schema.make(ast))(undefined);
};

const isText = (schema: Schema.Constraint) => {
	const kinds = kindsIn(Schema.toType(schema).ast);
	return kinds.every((kind) => kind === 'string') && !acceptsNull(schema);
};

const checkFlat = ({ fields }: RecordSchema) => {
	if (!fields['id'] || !isText(fields['id'])) refuse(ID_MISTAKE);
	for (const field of Object.keys(fields)) if (isStamp(field)) refuse(keptMistake(field));
	checkKeepable(Object.entries(fields));
};

const checkKeepable = (fields: ReadonlyArray<readonly [string, Schema.Constraint]>): void => {
	for (const [field, schema] of fields) {
		if (field in Object.prototype || RESERVED.some((name) => name === field))
			refuse(reservedMistake(field));
		if (canBeMissing(schema)) refuse(missingMistake(field));
		const parts = partsIn(schema);
		if (parts) {
			const inner = Object.entries(parts.part.fields);
			const reserved = inner.find(([name]) => name in Object.prototype)?.[0];
			if (reserved) refuse(reservedMistake(reserved));
			checkKeepable(inner.map(([name, each]) => [`${field}.${name}`, each]));
			continue;
		}
		const texts = textsOf(schema).map(({ schema }) => schema);
		const isWhole = [holdsEntries, fileIn, secretIn].some((holds) => holds(schema));
		if (!isWhole && !(texts.length > 0 ? texts : [schema]).every(isKeepable))
			refuse(nestedMistake(field));
		const accepts = Schema.is(Schema.toType(schema));
		if (holdsReferences(schema) && (!accepts([]) || (limitOf(schema) ?? 0) > MOST_REFERENCES))
			refuse(listedMistake(field));
		if ([schema, ...texts].some(isChanging)) refuse(changingMistake(field));
		const [mistake] = [schema, ...texts].flatMap(
			(each) => languagesMistake(each) ?? defaultMistake(each) ?? secretMistake(each) ?? []
		);
		if (mistake) refuse(`The field ${field} ${mistake}`);
	}
};

export type Recorded<S extends RecordSchema> = Schema.Struct<
	{ readonly [F in Exclude<keyof S['fields'], keyof Kept>]: S['fields'][F] } & Kept
> &
	RecordSchema;

export type Stamped<S extends RecordSchema> = Schema.Struct<
	{ readonly [F in Exclude<keyof S['fields'], Own>]: S['fields'][F] } & Kept & Stamps
> &
	RecordSchema;

export const stampedOf = <S extends RecordSchema>(name: string, { fields }: Recorded<S>) =>
	Schema.Struct({ ...withMarks(fields, name), ...STAMPS }) as unknown as Stamped<S>;

export type Readable<S extends RecordSchema> = [SecretOf<S>] extends [never]
	? S['Type']
	: Omit<S['Type'], SecretOf<S>>;

export const withListPlace = ({ fields }: RecordSchema): RecordSchema =>
	Schema.Struct({
		...fields,
		[LIST_PLACE]: Schema.optionalKey(Schema.String)
	}) as unknown as RecordSchema;

const flatOf = new WeakMap<Schema.Constraint, RecordSchema>();

export const recordOf = <S extends RecordSchema>(schema: S & Flat<S>): Recorded<S> => {
	if (CHECKED) checkFlat(schema);
	return Schema.Struct({ ...declaredIn(schema.fields), ...KEPT }) as unknown as Recorded<S>;
};

const storedOf = <S extends RecordSchema>(schema: S & Flat<S>): Recorded<S> => {
	if (CHECKED) checkFlat(schema);
	const stored = Schema.Struct({ ...storedIn(schema.fields), ...KEPT }) as unknown as Recorded<S>;
	flatOf.set(stored, schema);
	return stored;
};

export type Linked<F extends Schema.Struct.Fields> = Schema.Struct<
	F & { readonly id: typeof Schema.String; readonly revision: Kept['revision'] }
> &
	RecordSchema;

export const linkedOf = <F extends Schema.Struct.Fields>(schema: RecordSchema) => {
	if (CHECKED) checkFlat(schema);
	const withRevision = (fields: Schema.Struct.Fields) =>
		Schema.Struct({ ...fields, revision: KEPT.revision }) as unknown as Linked<F>;
	return {
		record: withRevision(declaredIn(schema.fields)),
		stored: withRevision(storedIn(schema.fields))
	};
};

export type LinkedAt<F extends Schema.Struct.Fields> = Schema.Struct<
	F & { readonly id: typeof Schema.String; readonly revision: Kept['revision'] } & Times
> &
	RecordSchema;

export const linkedAtOf = <F extends Schema.Struct.Fields>({ fields }: Linked<F>) =>
	Schema.Struct({ ...fields, ...TIMES }) as unknown as LinkedAt<F>;

const SNAPSHOT = ['_tag', 'record', 'by'];

export const isSnapshotOf = (
	schema: RecordSchema,
	fields: { readonly [field in string]?: Schema.Constraint }
) =>
	fields['record'] !== undefined &&
	flatOf.get(fields['record']) === schema &&
	fields['by'] === Actor &&
	Object.keys(fields).every((field) => SNAPSHOT.includes(field));

export const Actor = Schema.Struct({ id: Schema.String, name: Schema.String });
export type Actor = typeof Actor.Type;

export const snapshotOf = <S extends RecordSchema>(schema: S & Flat<S>) => ({
	record: storedOf<S>(schema),
	by: Actor
});

type MayLack<Field extends Schema.Constraint> = null extends Field['Type']
	? true
	: Field extends { readonly '~encoded.optionality': 'optional' }
		? true
		: false;

export type Inputs<S extends RecordSchema, Copied = never> = {
	readonly [F in Exclude<keyof S['fields'], 'id' | Copied>]: MayLack<S['fields'][F]> extends true
		? Schema.optionalKey<S['fields'][F]>
		: S['fields'][F];
};

export type Changes<S extends RecordSchema, Copied = never> = {
	readonly [F in Exclude<keyof S['fields'], 'id' | Copied>]: ChangeIn<S['fields'][F]>;
};

const withoutDefault = (field: Schema.Constraint) =>
	hasDefault(field) ? Schema.toType(field) : field;

const mayLack = (field: Schema.Constraint) => Schema.optionalKey(withoutDefault(field));

export type PartOf<S extends RecordSchema> = Schema.Struct<{
	readonly [F in keyof S['fields']]: PartIn<S['fields'][F]>;
}>['Type'];

export type Changed<Values, Fields> = {
	readonly [F in keyof Values]:
		Values[F] | (F extends keyof Fields ? Extract<Fields[F], Schema.Constraint>['Type'] : never);
};

export const partOf = <S extends RecordSchema>({ fields }: S) =>
	Schema.Struct(partsOf(seenIn(storedIn(fields)))) as unknown as Schema.Codec<PartOf<S>>;

const mapFields = <A>(
	fields: Schema.Struct.Fields,
	change: (schema: Schema.Constraint, field: string) => A
) =>
	Object.fromEntries(
		Object.entries(fields).flatMap(([field, schema]) =>
			field === 'id' ? [] : [[field, change(schema, field)]]
		)
	);

export const inputsOf = <S extends RecordSchema, Copied = never>(
	name: string,
	{ fields }: S,
	{ when, derives }: Use
) =>
	Struct.omit(
		mapFields(ofAggregate(fields, name), (field, id) =>
			isFilledIn(field) || isNeededInUse(field, when[id]) ? mayLack(field) : field
		),
		Object.keys(derives)
	) as unknown as Inputs<S, Copied>;

export const unsentIn = (
	schema: RecordSchema,
	when: Conditions
): Readonly<Record<string, unknown>> =>
	mapFields(schema.fields, (field, name) =>
		isNeededInUse(field, when[name]) ? undefined : initialOf(field)
	);

export const initialsOf = (schema: RecordSchema): Readonly<Record<string, unknown>> =>
	mapFields(schema.fields, initialOf);

export const unsetIn = (schema: RecordSchema): Readonly<Record<string, unknown>> =>
	mapFields(schema.fields, unsetOf);

export const changesOf = <S extends RecordSchema, Copied = never>(
	name: string,
	{ fields }: S,
	copies: Use['derives']
) =>
	changesIn(
		Struct.omit(ofAggregate(fields, name), ['id', ...Object.keys(copies)])
	) as unknown as Changes<S, Copied>;
