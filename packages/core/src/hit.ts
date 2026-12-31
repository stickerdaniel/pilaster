import { memoize } from 'effect/Function';
import * as Schema from 'effect/Schema';
import { outlineOf } from './field.ts';
import type { SearchAnswer } from './panel-source.ts';
import type { AnyResource } from './resource.ts';
import { decodedIn, encodedIn } from './stored.ts';
import { fitsInLine } from './subtitle.ts';

const IN_LINE = 3;
export const lineOf = memoize((resource: AnyResource) => {
	const { title, subtitle, list, detail, search, schema } = resource;
	const others = (ids: readonly string[]) =>
		ids.filter((id) => ![title, subtitle, 'id'].includes(id));
	const badge = others(detail).find(
		(id) => outlineOf(id, schema.fields[id] ?? Schema.Never).as === 'badge'
	);
	const isShort = (id: string) => fitsInLine(resource, id, ['relation']);
	const line = [
		...(subtitle === undefined ? [] : [subtitle]),
		...others(list).filter(isShort)
	].slice(0, IN_LINE);
	const searched = others(search).filter((id) => isShort(id) && !line.includes(id));
	return { badge, line, searched };
});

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
	return {
		id: row.record.id,
		title,
		record: Object.fromEntries(ids.map((id) => [id, encodedIn(resource, id, values[id])])),
		labels: Object.fromEntries(
			ids.flatMap((id) => {
				const label = labels[id];
				return label === undefined ? [] : [[id, label]];
			})
		)
	};
};

export const valueIn = (resource: AnyResource, { record }: Hit, id: string) =>
	id in record ? decodedIn(resource, id, record[id]) : undefined;
