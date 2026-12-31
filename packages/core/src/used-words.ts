import * as Schema from 'effect/Schema';
import { inputOutlinesOf, type AnyAction } from './action.ts';
import { refuse } from './declare.ts';
import { offersUsedIn, outlineOf } from './field.ts';
import { textsOf } from './languages.ts';
import { fieldsOfPart, partsIn } from './part-list.ts';
import { pathOf } from './paths.ts';
import type { AnyResource } from './resource.ts';

const mistakeIn = (id: string, schema: Schema.Constraint) => {
	if (textsOf(schema).length > 0)
		return 'and it holds a text in several languages. The table keeps them together, so nobody could count one of them. Leave offersUsed out';
	const { kind, as = kind } = outlineOf(id, schema);
	return as === 'text'
		? undefined
		: `and a person enters it as ${as}. Use offersUsed on a text of one line`;
};

export const checkUsedWords = (
	{ resourceName, schema, reads }: AnyResource,
	actions: readonly AnyAction[]
) => {
	const used = offersUsedIn(schema.fields);
	for (const [list, held] of Object.entries(schema.fields)) {
		const parts = partsIn(held);
		const [inner] = parts ? offersUsedIn(fieldsOfPart(parts)) : [];
		if (inner !== undefined)
			refuse(
				`The field ${pathOf(list, inner)} of ${resourceName} has offersUsed, and it belongs to a part. The table keeps the parts of a record together, so nobody could count its values. Leave offersUsed out, or make each part a record of its own`
			);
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
		const stray = inputOutlinesOf(action, schema).find(
			({ id, offersUsed }) => offersUsed && !used.includes(id)
		);
		if (stray)
			refuse(
				`The input ${stray.id} of ${action.actionName} has offersUsed, and ${resourceName} has no field ${stray.id} with it, so no record tells the values in use. Give the input the name of the field, or leave offersUsed out`
			);
	}
};
