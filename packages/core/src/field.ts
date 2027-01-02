import * as Exit from 'effect/Exit';
import { memoize } from 'effect/Function';
import * as Option from 'effect/Option';
import * as Schema from 'effect/Schema';
import * as SchemaAST from 'effect/SchemaAST';
import { acceptsNull, hasDefault, isList, itemsOf, present } from './ast.ts';
import { CHECKED } from './checked.ts';
import type { Labels } from './choice.ts';
import { refuse } from './declare.ts';
import {
	changeOfEntries,
	holdsEntries,
	type ChangeOfEntries,
	type ListOfEntries
} from './entries.ts';
import { UNITS, type Kind, type Look, type Unit, type Variant } from './kind.ts';
import {
	languagesOf,
	textsOf,
	type InLanguages,
	type Language,
	type TextsOf
} from './languages.ts';
import { linesOf } from './lines.ts';
import { pathOf } from './paths.ts';
import {
	changeOfParts,
	fieldsOfPart,
	nounOfParts,
	partsIn,
	type ChangeOfParts,
	type PartHeldIn
} from './part-list.ts';
import type { RecordSchema, RefersTo, TargetOf } from './record.ts';
import { secretIn } from './secret.ts';
import { changeOfList, MOST_REFERENCES, type ChangeOfList } from './reference-list.ts';
import { pluralOf, wordsOf, type Noun } from './words.ts';

declare module 'effect/Schema' {
	namespace Annotations {
		interface Annotations {
			readonly admin?:
				| {
						readonly kind?: Kind;
						readonly as?: Look;
						readonly variants?: Readonly<Record<string, Variant>>;
						readonly unit?: Unit;
						readonly whenEmpty?: string;
						readonly relation?: () => RecordSchema;
						readonly creates?: boolean;
						readonly follows?: readonly string[];
						readonly offersUsed?: true;
						readonly help?: string;
						readonly headings?: readonly string[];
						readonly from?: string;
						readonly syntax?: string;
						readonly currency?: string;
						readonly lasting?: string;
						readonly any?: 'title';
				  }
				| undefined;
			readonly decimals?: number | undefined;
			readonly holdsMarkup?: true | undefined;
			readonly whenEntered?: true | undefined;
		}
	}
}

type Admin = NonNullable<Schema.Annotations.Annotations['admin']>;

export interface FieldOutline {
	readonly id: string;
	readonly kind: Kind;
	readonly as: Look | undefined;
	readonly relation: RecordSchema | undefined;
	readonly creates: boolean | undefined;
	readonly follows: readonly string[];
	readonly offered?: boolean;
	readonly because?: string | undefined;
	readonly offersUsed?: true | undefined;
	readonly from: string | undefined;
	readonly any?: 'title' | undefined;
	readonly schema: Schema.Constraint;
}

export interface Field extends FieldOutline {
	readonly title: string;
	readonly headings: readonly string[];
	readonly help: string | undefined;
	readonly variants: Readonly<Record<string, Variant>>;
	readonly optional: boolean;
	readonly nullable: boolean;
	readonly madeOnSave: boolean;
	readonly maxLength: number | undefined;
	readonly most: number | undefined;
	readonly mayBeNegative: boolean;
	readonly choices: readonly string[];
	readonly labels: Labels;
	readonly unit: Unit | undefined;
	readonly decimals: number;
	readonly currency: string | undefined;
	readonly syntax: string | undefined;
	readonly isStored: boolean;
	readonly whenEmpty: string | undefined;
	readonly lasting: string | undefined;
	readonly initial: unknown;
	readonly within: Within | undefined;
	readonly language: Language | undefined;
	readonly autofill: string | undefined;
	readonly texts: readonly Field[];
	readonly parts: PartsShown | undefined;
}

interface Within {
	readonly of: string;
	readonly code: string;
	readonly title: string;
	readonly help: string | undefined;
}

interface PartsShown {
	readonly noun: Noun;
	readonly title: string;
	readonly fields: readonly Field[];
}

class KindUnknown extends Schema.TaggedError<KindUnknown>()('KindUnknown', {
	field: Schema.String
}) {
	override get message() {
		return `The schema of ${this.field} does not say how to show it. Annotate it with admin: { kind }.`;
	}
}

class TypeMissing extends Schema.TaggedError<TypeMissing>()('TypeMissing', {
	field: Schema.String,
	type: Schema.String
}) {
	override get message() {
		return `The field ${this.field} needs the field type ${this.type}, and the registry has none with that name.`;
	}
}

class UnitMissing extends Schema.TaggedError<UnitMissing>()('UnitMissing', {
	field: Schema.String
}) {
	override get message() {
		return `The schema of ${this.field} is a length of time and does not say which unit is stored. Annotate it with admin: { kind: 'duration', unit }, and one of ${UNITS.join(', ')} as the unit.`;
	}
}

export const typeFor = <T>(
	types: { readonly [type in string]?: T },
	{ id, as, kind }: FieldOutline
): T => {
	const name = as ?? kind;
	const type = types[name];
	if (!type) throw new TypeMissing({ field: id, type: name });
	return type;
};

const checksOf = (ast: SchemaAST.AST) => (ast.checks ?? []).map(({ annotations }) => annotations);

const annotationsOf = memoize(({ ast }: Schema.Constraint) =>
	[ast, present(ast)].flatMap((node) => [
		...checksOf(node).reverse(),
		node.annotations,
		node.context?.annotations
	])
);

const Limit = Schema.Struct({
	representation: Schema.Union([
		Schema.Struct({
			id: Schema.Literal('effect/schema/isMaxLength'),
			payload: Schema.Struct({ maxLength: Schema.Int })
		}),
		Schema.Struct({
			id: Schema.Literal('effect/schema/isBetweenLength'),
			payload: Schema.Struct({ maximum: Schema.Int })
		})
	])
});

const isLimit = Schema.is(Limit);

const limitIn = (annotations: unknown) => {
	if (!isLimit(annotations)) return [];
	const { payload } = annotations.representation;
	return ['maxLength' in payload ? payload.maxLength : payload.maximum];
};

const Floor = Schema.Struct({
	representation: Schema.Union([
		Schema.Struct({
			id: Schema.Literals(['effect/schema/isGreaterThanOrEqualTo', 'effect/schema/isBetween']),
			payload: Schema.Struct({ minimum: Schema.Finite })
		}),
		Schema.Struct({
			id: Schema.Literal('effect/schema/isGreaterThan'),
			payload: Schema.Struct({ exclusiveMinimum: Schema.Finite })
		})
	])
});

const isFloor = Schema.is(Floor);

const floorIn = (annotations: unknown) => {
	if (!isFloor(annotations)) return [];
	const { payload } = annotations.representation;
	return ['minimum' in payload ? payload.minimum : payload.exclusiveMinimum];
};

const MOST_DECIMALS = 15;

export const withDecimals = (decimals: number, annotations?: { readonly whenEntered: true }) =>
	Schema.makeFilter<number>((value) => Number(value.toFixed(decimals)) === value, {
		...annotations,
		message:
			decimals === 0
				? 'Enter a number without decimals.'
				: `Enter at most ${decimals} ${decimals === 1 ? 'decimal' : 'decimals'}.`,
		decimals
	});

export const isDecimal = (decimals: number) => {
	if (CHECKED && (!Number.isInteger(decimals) || decimals < 1 || decimals > MOST_DECIMALS))
		refuse(
			`A decimal number has 1 to ${MOST_DECIMALS} decimals, and ${decimals} is none of them. Use Schema.Int for a whole number`
		);
	return withDecimals(decimals);
};

export const Markup = () => Schema.String.annotate({ holdsMarkup: true });

export const literalsOf = (ast: SchemaAST.AST): readonly string[] => {
	if (SchemaAST.isLiteral(ast)) return [String(ast.literal)];
	const inner = SchemaAST.isUnion(ast) ? ast.types : itemsOf(ast);
	return [...new Set(inner.flatMap(literalsOf))];
};

const valuesOf = (ast: SchemaAST.AST): readonly unknown[] | undefined => {
	if (SchemaAST.isUnion(ast)) {
		const values = ast.types.map(valuesOf);
		return values.includes(undefined) ? undefined : values.flatMap((each) => each ?? []);
	}
	if (SchemaAST.isLiteral(ast)) return [ast.literal];
	if (SchemaAST.isBoolean(ast)) return [true, false];
	if (SchemaAST.isNull(ast)) return [null];
	return SchemaAST.isUndefined(ast) ? [undefined] : undefined;
};

export const everyValueOf = (schema: Schema.Constraint | undefined) => {
	if (!schema) return undefined;
	const values = valuesOf(Schema.toType(schema).ast);
	return values && SchemaAST.isOptional(schema.ast) ? [...values, undefined] : values;
};

const kindOf = (ast: SchemaAST.AST): Kind | undefined => {
	if (SchemaAST.isString(ast)) return ast.annotations?.holdsMarkup ? 'markup' : 'text';
	if (SchemaAST.isNumber(ast)) return 'number';
	if (SchemaAST.isBoolean(ast)) return 'boolean';
	const items = itemsOf(ast);
	if (items.length > 0)
		return items.every((item) => kindOf(item) === 'choice') ? 'choices' : undefined;
	const isChoice =
		SchemaAST.isLiteral(ast) || (SchemaAST.isUnion(ast) && ast.types.every(SchemaAST.isLiteral));
	return isChoice ? 'choice' : undefined;
};

const mayLack = (schema: Schema.Constraint) =>
	Schema.optionalKey(hasDefault(schema) ? Schema.toType(schema) : schema);

const copyOf = <A extends SchemaAST.AST>(ast: A, changes: Partial<A>): A =>
	Object.assign(Object.create(Object.getPrototypeOf(ast)), ast, changes);

type Marked = Pick<SchemaAST.Checks[number], 'annotations'>;

const isForEntering = ({ annotations }: Marked) => annotations?.whenEntered === true;

const withoutChecks = (
	ast: SchemaAST.AST,
	isLeftOut: (check: Marked) => boolean
): SchemaAST.AST => {
	const without = (inner: SchemaAST.AST) => withoutChecks(inner, isLeftOut);
	const [check, ...others] = (ast.checks ?? []).map((check) =>
		isLeftOut(check) ? new SchemaAST.Filter<unknown>(() => undefined, check.annotations) : check
	);
	const [link, ...links] = (ast.encoding ?? []).map(
		({ to, transformation }) => new SchemaAST.Link(without(to), transformation)
	);
	const changes = {
		checks: check && ([check, ...others] as const),
		encoding: link && ([link, ...links] as const)
	};
	if (SchemaAST.isUnion(ast)) return copyOf(ast, { ...changes, types: ast.types.map(without) });
	if (SchemaAST.isArrays(ast))
		return copyOf(ast, {
			...changes,
			elements: ast.elements.map(without),
			rest: ast.rest.map(without)
		});
	if (!SchemaAST.isObjects(ast)) return copyOf(ast, changes);
	return copyOf(ast, {
		...changes,
		propertySignatures: ast.propertySignatures.map(
			({ name, type }) => new SchemaAST.PropertySignature(name, without(type))
		)
	});
};

const eachOf = <Fields extends Schema.Struct.Fields>(
	fields: Fields,
	change: (schema: Schema.Constraint) => Schema.Constraint
) =>
	Object.fromEntries(
		Object.entries(fields).map(([id, schema]) => [id, change(schema)])
	) as unknown as Fields;

export const storedOf = memoize(({ ast }: Schema.Constraint): Schema.Constraint =>
	Schema.make(withoutChecks(ast, () => true))
);

export const storedIn = <Fields extends Schema.Struct.Fields>(fields: Fields) =>
	eachOf(fields, storedOf);

export const declaredIn = <Fields extends Schema.Struct.Fields>(fields: Fields) =>
	eachOf(fields, (schema) =>
		annotationsOf(schema).some((found) => found?.whenEntered)
			? Schema.make(withoutChecks(schema.ast, isForEntering))
			: schema
	);

const looseOf = (ast: SchemaAST.AST): SchemaAST.AST => {
	const [link, ...links] = (ast.encoding ?? []).map(
		({ to, transformation }) => new SchemaAST.Link(looseOf(to), transformation)
	);
	const changes = { checks: undefined, encoding: link && ([link, ...links] as const) };
	if (SchemaAST.isUnion(ast)) return copyOf(ast, { ...changes, types: ast.types.map(looseOf) });
	return SchemaAST.isArrays(ast)
		? copyOf(ast, { ...changes, elements: [], rest: itemsOf(ast).slice(0, 1) })
		: ast;
};

export const seenIn = <Fields extends Schema.Struct.Fields>(fields: Fields) =>
	Object.fromEntries(
		Object.entries(fields).map(([id, schema]) => [
			id,
			holdsReferences(schema) ? Schema.make(looseOf(schema.ast)) : schema
		])
	) as unknown as Fields;

const partOf = (schema: Schema.Constraint) => {
	const texts = textsOf(schema);
	if (texts.length === 0) return mayLack(schema);
	const each = Object.fromEntries(texts.map(({ code, schema }) => [code, mayLack(schema)]));
	const part = Schema.Struct(each).annotate({ ...present(schema.ast).annotations });
	return Schema.optionalKey(acceptsNull(schema) ? Schema.NullOr(part) : part);
};

const changeOf = (schema: Schema.Constraint): Schema.Constraint => {
	const parts = partsIn(schema);
	if (parts) return Schema.optionalKey(changeOfParts(schema, changesOf(fieldsOfPart(parts))));
	if (holdsEntries(schema)) return Schema.optionalKey(changeOfEntries(schema));
	return holdsReferences(schema) ? Schema.optionalKey(changeOfList(schema)) : partOf(schema);
};

export type PartIn<Field extends Schema.Constraint> = [TextsOf<Field>] extends [never]
	? Schema.optionalKey<Field>
	: Schema.optionalKey<
			null extends Field['Type'] ? Schema.NullOr<SomeTexts<Field>> : SomeTexts<Field>
		>;

type SomeTexts<Field extends Schema.Constraint> = InLanguages<{
	readonly [Code in keyof TextsOf<Field>]: Schema.optionalKey<
		Extract<TextsOf<Field>[Code], Schema.Constraint>
	>;
}>;

type HeldIn<Field extends Schema.Constraint> = [TargetOf<Field>] extends [never]
	? never
	: Extract<Field['Type'], readonly unknown[]>;

export type ChangeIn<Field extends Schema.Constraint> = Field extends ListOfEntries
	? Schema.optionalKey<ChangeOfEntries>
	: [PartHeldIn<Field>] extends [never]
		? [HeldIn<Field>] extends [never]
			? PartIn<Field>
			: Schema.optionalKey<ChangeOfList>
		: Schema.optionalKey<ChangeOfParts<Extract<PartHeldIn<Field>, RecordSchema>>>;

export const partsOf = <Fields extends Schema.Struct.Fields>(fields: Fields) =>
	Object.fromEntries(
		Object.entries(fields).map(([field, schema]) => [field, partOf(schema)])
	) as unknown as { readonly [F in keyof Fields]: PartIn<Fields[F]> };

export const changesOf = <Fields extends Schema.Struct.Fields>(fields: Fields) =>
	Object.fromEntries(
		Object.entries(fields).map(([field, schema]) => [field, changeOf(schema)])
	) as unknown as { readonly [F in keyof Fields]: ChangeIn<Fields[F]> };

const filledBy = (schema: Schema.Constraint) =>
	Schema.Struct({ value: schema }) as unknown as Schema.Codec<{ readonly value: unknown }>;

const defaultOf = (schema: Schema.Constraint): unknown =>
	hasDefault(schema)
		? Option.getOrUndefined(Schema.decodeUnknownOption(filledBy(schema))({}))?.value
		: undefined;

export const isMadeAtEachCall = memoize(
	(schema: Schema.Constraint) =>
		hasDefault(schema) && !Exit.isExit(Schema.decodeUnknownEffect(filledBy(schema))({}))
);

const isMadeAtOnce = memoize((schema: Schema.Constraint) =>
	Exit.isSuccess(Schema.decodeUnknownExit(filledBy(schema))({}))
);

export const CONSTRUCTED =
	'has a default from Schema.withConstructorDefault, which only code that calls make gets. Use Schema.withDecodingDefaultKey, so that forms and commands get it too';

export const languagesMistake = (field: Schema.Constraint) => {
	if (holdsEntries(field) && acceptsNull(field))
		return 'holds keys and values or none at all. An empty list has none, so leave Schema.NullOr out';
	if (!languagesOf(field)) return undefined;
	if (acceptsNull(field) || SchemaAST.isOptional(field.ast))
		return 'is a text in several languages or none at all. An empty text is a missing one, so leave Schema.NullOr and Schema.optionalKey out';
	return field.ast.checks
		? 'has a check over all its languages, and a change has only some of them. Put the check on the schema of the record'
		: undefined;
};

export const defaultMistake = (schema: Schema.Constraint) => {
	if (schema.ast.context?.constructorDefault) return CONSTRUCTED;
	return hasDefault(schema) && !isMadeAtOnce(schema)
		? 'has a default that gives no value at once, and a form cannot wait for one. Use Effect.succeed or Effect.sync, or leave the default out and ask the person for the value'
		: undefined;
};

const emptyOf = (schema: Schema.Constraint): unknown => {
	const read = Schema.decodeUnknownExit(Schema.toType(schema) as Schema.Codec<unknown>);
	return (isList(schema) ? [null, []] : [null, false, '']).find((empty) =>
		Exit.isSuccess(read(empty))
	);
};

const inEachLanguage = (
	schema: Schema.Constraint,
	valueOf: (text: Schema.Constraint) => unknown
) => {
	const texts = textsOf(schema);
	return texts.length === 0 || acceptsNull(schema)
		? valueOf(schema)
		: Object.fromEntries(texts.map(({ code, schema }) => [code, valueOf(schema)]));
};

export const emptyValueOf = (schema: Schema.Constraint): unknown => inEachLanguage(schema, emptyOf);

export const initialOf = (schema: Schema.Constraint): unknown =>
	inEachLanguage(schema, (each) => defaultOf(each) ?? emptyOf(each));

export const unsetOf = (schema: Schema.Constraint): unknown =>
	isMadeAtEachCall(schema) ? emptyOf(schema) : initialOf(schema);

const TYPED: readonly Kind[] = ['text', 'longText', 'markdown', 'markup', 'code'];

const inItemsOf = ({ ast }: Schema.Constraint) =>
	itemsOf(ast).flatMap((item) => annotationsOf(Schema.make(item)));

const adminOf = memoize((schema: Schema.Constraint): Admin => {
	const listed = inItemsOf(schema).find((found) => found?.admin?.relation)?.admin;
	return Object.assign(
		{},
		listed && {
			relation: listed.relation,
			follows: listed.follows,
			creates: listed.creates
		},
		...annotationsOf(schema)
			.map((found) => found?.admin)
			.reverse()
	);
});

export const refersTo =
	<Target extends RecordSchema>(
		relation: () => Target,
		{ create = true }: { readonly create?: boolean } = {}
	) =>
	<S extends Schema.Top>(schema: S) =>
		schema.annotate({
			admin: { ...adminOf(schema), relation, creates: create }
		}) as unknown as S & RefersTo<Target>;

export const lasting =
	(says: string) =>
	<S extends Schema.Top>(schema: S): S =>
		schema.annotate({ admin: { ...adminOf(schema), lasting: says } }) as unknown as S;

export const targetOf = (schema: Schema.Constraint | undefined) =>
	schema && adminOf(schema).relation?.();

export const holdsReferences = (schema: Schema.Constraint) =>
	isList(schema) && adminOf(schema).relation !== undefined;

export const holdsSeveral = (schema: Schema.Constraint) =>
	['choices', 'tags'].includes(adminOf(schema).kind ?? kindOf(schema.ast) ?? '');

export const followingIn = (fields: Schema.Struct.Fields): readonly string[] =>
	Object.entries(fields).flatMap(([id, schema]) => [
		...(adminOf(schema).follows?.length ? [id] : []),
		...followingIn(partsIn(schema)?.part.fields ?? {})
	]);

export const referencesIn = ({ fields }: RecordSchema): readonly string[] =>
	Object.entries(fields).flatMap(([id, schema]) => (adminOf(schema).relation ? [id] : []));

const adminIn = (schemas: readonly Schema.Constraint[]): Admin =>
	Object.assign({}, ...schemas.map((schema) => adminOf(schema)).reverse());

const withTexts = (schemas: readonly Schema.Constraint[]) =>
	schemas.flatMap((schema) => [schema, ...textsOf(schema).map(({ schema }) => schema)]);

export const kindSetFor = (schema: Schema.Constraint) => adminOf(schema).kind;

export const relationOf = (...schemas: readonly Schema.Constraint[]) => adminIn(schemas).relation;

export const outlineOf = (id: string, ...schemas: readonly Schema.Constraint[]): FieldOutline => {
	const admin = adminIn(withTexts(schemas));
	const relation = admin.relation?.();
	const [schema] = schemas;
	const [text = schema] = textsOf(schema).map(({ schema }) => schema);
	const kind =
		admin.kind ??
		(relation
			? isList(schema ?? Schema.Never)
				? 'relations'
				: 'relation'
			: text && kindOf(present(text.ast)));
	if (!schema || !kind) throw new KindUnknown({ field: id });
	if (kind === 'duration' && !admin.unit) throw new UnitMissing({ field: id });
	const { as, from, follows = [], creates, offersUsed, any } = admin;
	return { id, kind, as, relation, creates, follows, offersUsed, from, any, schema };
};

export const offersUsedIn = (fields: Schema.Struct.Fields): readonly string[] =>
	Object.entries(fields).flatMap(([id, schema]) => {
		const isAsked =
			adminIn(withTexts([schema])).offersUsed ||
			inItemsOf(schema).some((found) => found?.admin?.offersUsed);
		return isAsked ? [id] : [];
	});

const eachCheck = (schemas: readonly Schema.Constraint[]) =>
	schemas.flatMap(({ ast }) => checksOf(present(ast)));

export const limitOf = (...schemas: readonly Schema.Constraint[]) => {
	const limits = eachCheck(schemas).flatMap(limitIn);
	return limits.length > 0 ? Math.min(...limits) : undefined;
};

const nameOf = (id: string) =>
	id.endsWith('Ids') ? pluralOf(id.slice(0, -'Ids'.length)) : id.replace(/Id$/, '');

export const fieldOf = (id: string, ...schemas: readonly Schema.Constraint[]): Field => {
	const outline = outlineOf(id, ...schemas);
	const { kind, relation, schema } = outline;
	const secrets = schemas.flatMap((each) => secretIn(each)?.value ?? []);
	const annotations = withTexts([...schemas, ...secrets]).flatMap((schema) =>
		annotationsOf(schema)
	);
	const [title] = annotations.flatMap((found) =>
		typeof found?.title === 'string' ? [found.title] : []
	);
	const [help] = annotations.flatMap((found) => found?.admin?.help ?? []);
	const labels =
		[...annotations, ...inItemsOf(schema)].find((found) => found?.labels)?.labels ?? {};
	const decimals = annotations.find((found) => found?.decimals)?.decimals ?? 0;
	const { variants = {}, unit, whenEmpty, lasting, headings = [] } = adminIn(schemas);
	const { currency, syntax } = adminIn(withTexts(schemas));
	const accepts = Schema.is(Schema.toType(schema));
	const holdsMany = isList(schema);
	const parts = partsIn(schema);
	const about = { title: title ?? wordsOf(relation ? nameOf(id) : id), help };
	const limit =
		limitOf(...schemas.map((each) => secretIn(each)?.value ?? each)) ??
		(relation && holdsMany ? MOST_REFERENCES : undefined);
	const texts = textsOf(schema).map(({ code, name }): Field => {
		const own = schemas.flatMap(textsOf).filter((text) => text.code === code);
		const line = linesOf(schema)?.find((line) => line.code === code);
		const place = { id: pathOf(id, code), within: { of: id, code, ...about } };
		const text = own.map(({ schema }) => schema);
		return line
			? {
					...fieldOf(id, ...text),
					...place,
					title: name,
					optional: !line.needed,
					nullable: schemas.some(acceptsNull),
					autofill: `section-${id} ${line.autofill}`
				}
			: { ...fieldOf(id, ...text, ...schemas), ...about, ...place, language: { code, name } };
	});
	return {
		...outline,
		...about,
		headings,
		optional:
			texts.length > 0
				? accepts(null) || texts.every(({ optional }) => optional)
				: accepts(null) ||
					accepts(undefined) ||
					(TYPED.includes(kind) && accepts('')) ||
					(holdsMany && accepts([])),
		nullable: schemas.some(acceptsNull),
		madeOnSave: false,
		maxLength: holdsMany ? undefined : limit,
		most: holdsMany ? limit : undefined,
		mayBeNegative: !eachCheck(schemas)
			.flatMap(floorIn)
			.some((floor) => floor >= 0),
		choices: literalsOf(present(schema.ast)),
		labels,
		variants,
		unit,
		decimals,
		currency,
		syntax,
		isStored: false,
		whenEmpty: whenEmpty ?? (kind === 'secret' ? 'Empty' : undefined),
		lasting: lasting ?? (kind === 'secret' ? 'Its former value cannot come back.' : undefined),
		initial: schemas
			.filter((each) => !isMadeAtEachCall(each))
			.map(defaultOf)
			.find((found) => found !== undefined),
		within: undefined,
		language: undefined,
		autofill: undefined,
		texts,
		parts: parts && {
			noun: nounOfParts(id, parts),
			title: parts.title,
			fields: Object.entries(parts.part.fields).flatMap(([inner, each]) =>
				inner === 'id' && parts.title !== inner ? [] : [fieldOf(inner, each)]
			)
		}
	};
};
