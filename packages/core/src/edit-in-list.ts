import { inputOutlinesOf } from './action.ts';
import { refuse } from './declare.ts';
import type { Kind } from './kind.ts';
import type { FieldOf, RecordSchema } from './record.ts';
import type { AnyResource } from './resource.ts';

const IN_A_CELL: readonly Kind[] = [
	'text',
	'number',
	'money',
	'boolean',
	'choice',
	'date',
	'relation'
];

type OneValue = string | number | boolean | null | undefined;

export type EditableIn<S> = S extends RecordSchema
	? {
			[Field in FieldOf<S>]: [S['Type'][Field & keyof S['Type']]] extends [OneValue]
				? Field
				: never;
		}[FieldOf<S>]
	: never;

export const checkEdits = ({
	resourceName,
	editInList,
	update,
	schema
}: Pick<AnyResource, 'resourceName' | 'editInList' | 'update' | 'schema'>) => {
	if (editInList.length === 0) return;
	const asked = update ? inputOutlinesOf(update, schema) : [];
	for (const field of editInList) {
		const input = asked.find(({ id }) => id === field);
		if (!input)
			return refuse(
				`${resourceName} changes ${field} in its list, and ${update ? `its update action ${update.actionName} does not ask for it` : 'it has no update action'}. Take ${field} out of editInList, or let the update action ask for it`
			);
		if (!IN_A_CELL.includes(input.kind))
			return refuse(
				`${resourceName} changes ${field} in its list, and a cell has no editor for the kind ${input.kind}. It has one for ${IN_A_CELL.join(', ')}. Take ${field} out of editInList`
			);
	}
};
