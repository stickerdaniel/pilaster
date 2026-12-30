import * as Schema from 'effect/Schema';
import { fieldOf, targetOf } from './field.ts';
import type { AnyResource } from './resource.ts';
import { nounOf, pluralOf, type Noun } from './words.ts';

export interface LinkEnd {
	readonly field: string;
	readonly target: AnyResource | undefined;
	readonly noun: Noun;
}

export const otherEndOf = (
	{ between, schema }: Pick<AnyResource, 'between' | 'schema'>,
	through: string,
	among: readonly AnyResource[]
): LinkEnd | undefined => {
	const field = between?.includes(through) ? between.find((id) => id !== through) : undefined;
	if (field === undefined) return undefined;
	const targetIn = (id: string) => targetOf(schema.fields[id] ?? Schema.Never);
	const target = among.find((each) => each.schema === targetIn(field));
	const isTwin = targetIn(field) === targetIn(through);
	const named = isTwin ? undefined : target?.noun;
	const { title } = fieldOf(field, schema.fields[field] ?? Schema.Never);
	return { field, target, noun: named ?? nounOf(pluralOf(title)) };
};
