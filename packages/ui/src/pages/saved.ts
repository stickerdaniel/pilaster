import * as Schema from 'effect/Schema';
import { availableAfter, mergedInto, type AnyResource } from '#repo/core/internal';
import type { AnyRow } from './kit.ts';

export const SavedChange = Schema.Struct({
	resource: Schema.String,
	id: Schema.String,
	at: Schema.Number,
	record: Schema.NullOr(Schema.Record(Schema.String, Schema.Unknown)),
	labels: Schema.Record(Schema.String, Schema.UndefinedOr(Schema.String))
});
export type SavedChange = typeof SavedChange.Type;

export const applySaved = <Each extends AnyRow>(
	resource: AnyResource,
	row: Each,
	saved: readonly SavedChange[]
): Each | null => {
	const own = saved.filter(({ id }) => id === row.record.id);
	if (own.length === 0) return row;
	if (own.some(({ record }) => record === null)) return null;
	const { fields } = resource.schema;
	const record = own.reduce(
		(stored, { record }) => ({ ...stored, ...mergedInto(fields, stored, record ?? {}) }),
		row.record as Readonly<Record<string, unknown>>
	) as Each['record'];
	const labels = Object.assign({}, row.labels, ...own.map(({ labels }) => labels));
	return {
		...row,
		record,
		labels,
		locked: undefined,
		available: availableAfter(resource, row.available, record)
	};
};
