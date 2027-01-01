import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import * as SchemaAST from 'effect/SchemaAST';
import { acceptsNull, hasDefault } from './ast.ts';
import { holdsEntries } from './entries.ts';
import { CHECKED } from './checked.ts';
import { refuse } from './declare.ts';
import { defaultMistake, holdsReferences, languagesMistake, outlineOf } from './field.ts';
import { textsOf } from './languages.ts';
import { atMostParts, eachPartOnce, MOST_PARTS, partsIn, type ListOfParts } from './part-list.ts';
import type { FieldOf, RecordSchema } from './record.ts';
import { secretIn } from './secret.ts';
import type { Noun } from './words.ts';

const HOLDS =
	'A part holds the fields of a record, except lists of references, parts, keys and values, and secrets';

const emptyIn = (schema: Schema.Constraint) => {
	const accepts = Schema.is(Schema.toType(schema));
	return [null, '', []].find((value) => accepts(value));
};

const mistakeIn = (field: string, schema: Schema.Constraint) => {
	if (partsIn(schema)) return `holds parts. ${HOLDS}`;
	if (holdsEntries(schema)) return `holds keys and values. ${HOLDS}`;
	if (secretIn(schema)) return `holds a secret. ${HOLDS}`;
	if (holdsReferences(schema)) return `holds a list of references. ${HOLDS}`;
	if (SchemaAST.isOptional(schema.ast))
		return 'may be left out, and a table shows each field of a part. Use Schema.NullOr';
	try {
		outlineOf(field, schema);
	} catch {
		return `holds something that a table cannot show. ${HOLDS}`;
	}
	return [schema, ...textsOf(schema).map(({ schema }) => schema)]
		.map((each) => languagesMistake(each) ?? defaultMistake(each))
		.find((mistake) => mistake !== undefined);
};

const orEmpty = (field: string, schema: Schema.Constraint): Schema.Constraint => {
	const texts = textsOf(schema);
	const empty =
		texts.length > 0 && !acceptsNull(schema)
			? Object.fromEntries(texts.map(({ code }) => [code, '']))
			: emptyIn(schema);
	if (hasDefault(schema)) return schema;
	if (empty !== undefined)
		return (schema as Schema.Codec<unknown>).pipe(
			Schema.withDecodingDefaultKey(Effect.succeed(empty))
		);
	return (schema as Schema.Top).annotateKey({
		messageMissingKey: `This part has no ${field}. When the field came later than the part, give it a first value with Schema.withDecodingDefaultKey, or make it Schema.NullOr`
	});
};

const checkPart = (part: RecordSchema, title: string, most: number) => {
	const { id, ...fields } = part.fields;
	if (!id) return refuse('A part needs the field id as a text, so that a change can name the part');
	if (hasDefault(id) || acceptsNull(id) || SchemaAST.isOptional(id.ast))
		refuse('The field id names a part, so each part needs its own. Declare it as Schema.String');
	if (!Object.hasOwn(part.fields, title))
		refuse(
			`The title ${title} is no field of the part. It has ${Object.keys(part.fields).join(', ')}`
		);
	if (!Number.isInteger(most) || most < 1 || most > MOST_PARTS)
		refuse(
			`A list holds 1 to ${MOST_PARTS} parts, and most: ${most} is none of them. Make each part a record of its own when there are more`
		);
	for (const [field, schema] of Object.entries(fields)) {
		const mistake = mistakeIn(field, schema);
		if (mistake) refuse(`The field ${field} of a part ${mistake}`);
	}
};

export const Parts = <P extends RecordSchema>(
	part: P,
	{
		title,
		most = 50,
		noun
	}: { readonly title: FieldOf<P>; readonly most?: number; readonly noun?: Noun }
): ListOfParts<P> => {
	const { id, ...fields } = part.fields;
	if (CHECKED) checkPart(part, title, most);
	const held = Schema.Struct({
		id: id as Schema.Codec<string>,
		...Object.fromEntries(
			Object.entries(fields).map(([field, schema]) => [field, orEmpty(field, schema)])
		)
	});
	return Schema.Array(held)
		.annotate({
			admin: { kind: 'parts' },
			parts: { part: held, checked: part, title, noun, most }
		})
		.check(eachPartOnce, atMostParts(most))
		.pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))) as unknown as ListOfParts<P>;
};
