import * as Schema from 'effect/Schema';
import { refuse } from './declare.ts';
import type { Viewer } from './lens.ts';
import { fieldsOfWhere, mayNarrow } from './own-filter.ts';
import { mayRead, takes, type AnyResource } from './resource.ts';

export const MOST_COUNTED = 1000;

export const Waiting = Schema.Struct({
	resource: Schema.String,
	lens: Schema.optionalKey(Schema.String),
	count: Schema.Int
});
export type Waiting = typeof Waiting.Type;

export const waitingText = (count: number) =>
	count >= MOST_COUNTED ? `${MOST_COUNTED - 1}+` : String(count);

export const tellsWaiting = (resource: AnyResource, viewer: Viewer) =>
	resource.waits !== undefined &&
	mayRead(resource, 'list', viewer.holds) &&
	mayNarrow(resource, viewer.person, fieldsOfWhere(resource.waits));

export const checkWaits = (resource: AnyResource) => {
	const { resourceName, schema, filters, waits } = resource;
	if (!waits) return;
	const fields = fieldsOfWhere(waits);
	const unknown = fields.find((field) => !(field in schema.fields));
	if (unknown !== undefined)
		refuse(`${resourceName} waits by ${unknown}, which the schema does not have`);
	if (fields.length === 0)
		refuse(
			`${resourceName} names no field in waits, so every record would wait. Name at least one`
		);
	if ('from' in resource) return;
	const stray = fields.find((field) => !filters.includes(field));
	if (stray !== undefined)
		refuse(
			`${resourceName} waits by ${stray}, and its query total takes the filters alone, so add ${stray} to filters`
		);
	const unread = Object.entries(waits).find(([field, value]) => !takes(resource, field, [value]));
	if (unread)
		refuse(
			`${resourceName} waits by ${unread[0]}, whose filter takes no single value such as ${JSON.stringify(unread[1])}. Count these records with a lens`
		);
};
