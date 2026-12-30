import * as Schema from 'effect/Schema';
import { refuse } from './declare.ts';
import { outlineOf } from './field.ts';
import type { Kind } from './kind.ts';
import { textsOf } from './languages.ts';
import type { AnyResource } from './resource.ts';

const IN_ONE_LINE: readonly Kind[] = [
	'text',
	'number',
	'date',
	'dateTime',
	'time',
	'duration',
	'choice',
	'email',
	'slug',
	'country',
	'money'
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
	if (subtitle === undefined) return;
	if (subtitle === title)
		refuse(`${resourceName} has ${title} as its title and its subtitle. Use another field`);
	if (!(subtitle in resource.schema.fields) || !fitsInLine(resource, subtitle))
		refuse(
			`The subtitle of ${resourceName} is ${subtitle}, and this field is no short text, number, time or choice. A reference, a badge, a list, a file and a text in several languages cannot stand there`
		);
};
