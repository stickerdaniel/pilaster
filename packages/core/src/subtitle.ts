import * as Schema from 'effect/Schema';
import { refuse } from './declare.ts';
import { outlineOf } from './field.ts';
import { PLAIN, type Kind } from './kind.ts';
import { textsOf } from './languages.ts';
import type { AnyResource } from './resource.ts';

const IN_ONE_LINE: readonly Kind[] = [
	...PLAIN,
	'dateTime',
	'time',
	'duration',
	'email',
	'slug',
	'country'
];

export const fitsInLine = (
	{ schema }: Pick<AnyResource, 'schema'>,
	id: string,
	others: readonly Kind[] = []
) => {
	const held = schema.fields[id] ?? Schema.Never;
	const { kind, as } = outlineOf(id, held);
	return [...IN_ONE_LINE, ...others].includes(kind) && as !== 'badge' && textsOf(held).length === 0;
};

export const checkSubtitle = (resource: AnyResource) => {
	const { resourceName, title, subtitle } = resource;
	if (
		subtitle !== undefined &&
		(subtitle === title || !fitsInLine(resource, subtitle, ['relation']))
	)
		refuse(
			`The subtitle of ${resourceName} is ${subtitle}. Use another short text, a number, a time, a choice or one reference`
		);
};
