import * as Equal from 'effect/Equal';
import * as Record from 'effect/Record';
import * as Struct from 'effect/Struct';
import {
	emptyValueOf,
	inputNamesOf,
	refuse,
	secretIn,
	unsetOf,
	useIn,
	type AnyAction,
	type RecordSchema
} from '#repo/core/internal';
import { ownIn } from './offers.ts';
import { checkReference, referenceIn } from './path.ts';
import { ownFieldAt } from './use.ts';

export type Suggests = AnyAction['suggests'];

export const suggestsBeside = (suggests: Suggests = {}, between: readonly string[]): Suggests =>
	Record.map(suggests as Required<Suggests>, (suggest) =>
		typeof suggest === 'function'
			? (typed: never) => suggest(Struct.omit(typed as object, between as never) as never)
			: suggest
	);

const isBlank = (value: unknown) => value === undefined || value === null || value === '';

interface Suggesting {
	readonly resourceName: string;
	readonly schema: RecordSchema;
	readonly suggests: Suggests;
	readonly between: readonly string[];
	readonly forms: readonly AnyAction[];
}

export const checkSuggests = ({ resourceName, schema, suggests, between, forms }: Suggesting) => {
	if (forms.length === 0)
		refuse(
			`${resourceName} has suggests, and its forms are actions of your own. Give suggests to these actions`
		);
	const { derives } = useIn(schema);
	const asked = forms.flatMap(({ command }) => inputNamesOf(command));
	for (const [field, suggest] of Object.entries(suggests)) {
		const at = `${resourceName} suggests ${field}`;
		const own = ownFieldAt(at, schema, field, between);
		if (secretIn(own))
			refuse(`${at}, a secret. A form would show a suggested value. Take another field`);
		const copied = ownIn(derives, field);
		if (copied !== undefined)
			refuse(
				`${at}, and the server copies ${field} from ${referenceIn(copied)}. Take it out of suggests`
			);
		if (!asked.includes(field))
			refuse(`${at}, and no form asks for ${field}. Take it out of suggests`);
		if (emptyValueOf(own) === false)
			refuse(
				`${at}, and a yes or no is never empty, so no suggestion could fill it in. Make ${field} Schema.NullOr(Schema.Boolean)`
			);
		const first = unsetOf(own);
		if (!isBlank(first) && !Equal.equals(first, emptyValueOf(own)))
			refuse(
				`${at}, and a field with a default is never empty, so no suggestion could fill it in. Take the default out`
			);
		if (typeof suggest !== 'string') continue;
		checkReference(`suggests of ${resourceName} has ${field}`, schema, suggest);
		if (between.includes(referenceIn(suggest)))
			refuse(`${at} from ${suggest}, and one "Add" takes several records there. Use derives`);
	}
};
