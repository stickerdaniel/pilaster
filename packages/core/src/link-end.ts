import * as Schema from 'effect/Schema';
import { fieldOf, targetOf } from './field.ts';
import type { AnyResource } from './resource.ts';
import { nounOf, pluralOf, type Noun } from './words.ts';

export interface LinkEnd {
	readonly field: string;
	readonly target: AnyResource | undefined;
	readonly noun: Noun;
	readonly isShared: boolean;
}

const targetAt = ({ schema }: Pick<AnyResource, 'schema'>, field: string) =>
	targetOf(schema.fields[field] ?? Schema.Never);

const endAcross = (
	{ between, schema }: Pick<AnyResource, 'between' | 'schema'>,
	through: string,
	among: readonly AnyResource[]
) => {
	const field = between?.includes(through) ? between.find((id) => id !== through) : undefined;
	if (field === undefined) return undefined;
	const target = among.find((each) => each.schema === targetAt({ schema }, field));
	const isTwin = targetAt({ schema }, field) === targetAt({ schema }, through);
	const named = isTwin ? undefined : target?.noun;
	const { title } = fieldOf(field, schema.fields[field] ?? Schema.Never);
	return { field, target, noun: named ?? nounOf(pluralOf(title)) };
};

export const otherEndOf = (
	link: Pick<AnyResource, 'between' | 'schema' | 'resourceName'>,
	through: string,
	among: readonly AnyResource[]
): LinkEnd | undefined => {
	const end = endAcross(link, through, among);
	const here = targetAt(link, through);
	const isShared = among.some(
		(each) =>
			each.resourceName !== link.resourceName &&
			each.between?.some(
				(field) =>
					targetAt(each, field) === here &&
					endAcross(each, field, among)?.noun.other === end?.noun.other
			)
	);
	return end && { ...end, isShared };
};
