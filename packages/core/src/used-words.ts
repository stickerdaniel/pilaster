import * as Schema from 'effect/Schema';
import * as SchemaAST from 'effect/SchemaAST';
import { askedFields, inputOutlinesOf, type AnyAction } from './action.ts';
import { itemsOf, present } from './ast.ts';
import { refuse } from './declare.ts';
import { offersUsedIn, outlineOf } from './field.ts';
import { textsOf } from './languages.ts';
import { fieldsOfPart, partsIn } from './part-list.ts';
import { pathOf } from './paths.ts';
import { listChangedBy } from './reference-list.ts';
import type { AnyResource } from './resource.ts';
import { secretIn } from './secret.ts';

const mistakeIn = (id: string, schema: Schema.Constraint) => {
	if (secretIn(schema))
		return 'and it holds a secret. The texts in use are what others typed. Leave offersUsed out';
	if (textsOf(schema).length > 0)
		return 'and it holds a text in several languages. The table keeps them together, so nobody could count one of them. Leave offersUsed out';
	const { kind, as = kind } = outlineOf(id, schema);
	return as === 'text'
		? undefined
		: `and a person enters it as ${as}. Use offersUsed on a text of one line`;
};

const fieldsWithin = ({ ast }: Schema.Constraint): Schema.Struct.Fields =>
	Object.fromEntries(
		[present(ast), ...itemsOf(ast).map(present)]
			.filter(SchemaAST.isObjects)
			.flatMap(({ propertySignatures }) =>
				propertySignatures.map(({ name, type }) => [String(name), Schema.make(type)] as const)
			)
	);

const usedWithin = (id: string, schema: Schema.Constraint): string | undefined => {
	if (textsOf(schema).length > 0) return undefined;
	const parts = partsIn(schema);
	return Object.entries(parts ? fieldsOfPart(parts) : fieldsWithin(schema))
		.map(([field, held]) =>
			offersUsedIn({ [field]: held }).length > 0
				? pathOf(id, field)
				: usedWithin(pathOf(id, field), held)
		)
		.find((found) => found !== undefined);
};

const refuseInPart = (place: string) =>
	refuse(
		`${place} has offersUsed, and it belongs to a part. The table keeps the parts of a record together, so nobody could count its values. Leave offersUsed out, or make each part a record of its own`
	);

export const checkUsedWords = (
	{ resourceName, schema, reads }: AnyResource,
	actions: readonly AnyAction[]
) => {
	const used = offersUsedIn(schema.fields);
	for (const [list, held] of Object.entries(schema.fields)) {
		const inner = usedWithin(list, held);
		if (inner !== undefined) refuseInPart(`The field ${inner} of ${resourceName}`);
	}
	for (const field of used) {
		const mistake = mistakeIn(field, schema.fields[field] ?? Schema.Never);
		if (mistake) refuse(`The field ${field} of ${resourceName} has offersUsed, ${mistake}`);
	}
	const [first] = used;
	if (first !== undefined && !reads.choices)
		refuse(
			`The field ${first} of ${resourceName} has offersUsed, so the reads of ${resourceName} need the query choices. Without a table of its records, nobody knows the values in use`
		);
	for (const action of actions) {
		for (const [id, asked] of askedFields(action)) {
			const inner = usedWithin(id, listChangedBy(asked) ?? asked);
			if (inner !== undefined) refuseInPart(`The input ${inner} of ${action.actionName}`);
		}
		const stray = inputOutlinesOf(action, schema).find(
			({ id, offersUsed }) => offersUsed && !used.includes(id)
		);
		if (stray)
			refuse(
				`The input ${stray.id} of ${action.actionName} has offersUsed, and ${resourceName} has no field ${stray.id} with it, so no record tells the values in use. Give the input the name of the field, or leave offersUsed out`
			);
	}
};
