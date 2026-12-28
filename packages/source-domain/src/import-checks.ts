import * as Schema from 'effect/Schema';
import { fieldOf, refuse } from '#repo/core/internal';
import { kindOf } from './flat.ts';
import type { Importing } from './import.ts';
import { IMPORT } from './run.ts';

const REASON_TITLE = 'Why this row stayed out';

export const checkImport = ({ listed, by }: Importing) => {
	const { resourceName, schema, actions } = listed.resource();
	const { editable } = listed.origin.aggregate as unknown as {
		readonly editable: readonly string[];
	};
	if (actions.some(({ actionName }) => actionName === IMPORT))
		refuse(
			`${resourceName} has imports and an action with the name ${IMPORT}. Give the action another name`
		);
	const taken = Object.entries(schema.fields).find(
		([field, held]) => fieldOf(field, held).title === REASON_TITLE
	);
	if (taken)
		refuse(
			`The field ${taken[0]} of ${resourceName} has the title "${REASON_TITLE}", which an import gives to its last column. Give the field another title`
		);
	if (by === undefined) return;
	if (!editable.includes(by))
		refuse(
			`${resourceName} would find the record of a row by ${by}, which nobody can set. Use a field of the form, or leave by out`
		);
	const held = schema.fields[by];
	const isWhole = held && !Schema.is(Schema.toType(held))(0.5);
	const kind = held && kindOf(held);
	if (kind !== 'string' && !(kind === 'number' && isWhole))
		refuse(
			`${resourceName} would find the record of a row by ${by}, and this field holds no text and no whole number. Use such a field, or leave by out`
		);
};
