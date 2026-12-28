import { memoize } from 'effect/Function';
import * as Schema from 'effect/Schema';
import { outlineOf } from './field.ts';
import type { Kind } from './kind.ts';
import { textsOf } from './languages.ts';
import type { SearchAnswer } from './panel-source.ts';
import type { AnyResource } from './resource.ts';

const IN_LINE = 3;
const SHORT: readonly Kind[] = [
	'text',
	'number',
	'date',
	'dateTime',
	'time',
	'duration',
	'choice',
	'relation',
	'email',
	'slug',
	'country',
	'money'
];

export const lineOf = memoize((resource: AnyResource) => {
	const { title, list, detail, search, schema } = resource;
	const outline = (id: string) => outlineOf(id, schema.fields[id] ?? Schema.Never);
	const others = (ids: readonly string[]) => ids.filter((id) => id !== title && id !== 'id');
	const badge = others(detail).find((id) => outline(id).as === 'badge');
	const isShort = (id: string) => {
		const { kind, as } = outline(id);
		return SHORT.includes(kind) && as !== 'badge' && textsOf(schema.fields[id]).length === 0;
	};
	const line = others(list).filter(isShort).slice(0, IN_LINE);
	const searched = others(search).filter((id) => isShort(id) && !line.includes(id));
	return { badge, line, searched };
});

const codecOf = memoize((schema: Schema.Constraint) =>
	Schema.toCodecJson(schema as unknown as Schema.Codec<unknown>)
);

export type Hit = SearchAnswer['groups'][number]['hits'][number];

export const hitOf = (
	resource: AnyResource,
	title: string | null,
	row: { readonly record: { readonly id: string }; readonly labels: object }
): Hit => {
	const { badge, line, searched } = lineOf(resource);
	const [values, labels] = [row.record, row.labels].map(
		(each) => each as Readonly<Record<string, unknown>>
	) as [Readonly<Record<string, unknown>>, Readonly<Record<string, string | undefined>>];
	const ids = [...line, ...searched, ...(badge === undefined ? [] : [badge])].filter(
		(id) => values[id] !== undefined && values[id] !== null
	);
	const encoded = (id: string) =>
		Schema.encodeUnknownSync(codecOf(resource.schema.fields[id] ?? Schema.Never))(values[id]);
	return {
		id: row.record.id,
		title,
		record: Object.fromEntries(ids.map((id) => [id, encoded(id)])),
		labels: Object.fromEntries(
			ids.flatMap((id) => {
				const label = labels[id];
				return label === undefined ? [] : [[id, label]];
			})
		)
	};
};

export const valueIn = ({ schema }: AnyResource, { record }: Hit, id: string) =>
	id in record
		? Schema.decodeUnknownSync(codecOf(schema.fields[id] ?? Schema.Never))(record[id])
		: undefined;
