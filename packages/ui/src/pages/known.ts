import * as Struct from 'effect/Struct';
import type { AnyResource } from '#repo/core/internal';
import { valuesOf, type AnyRow, type Values } from './kit.ts';
import { revisionIn } from './saved.ts';

export const knownIn = (row: AnyRow, known: { readonly record: object } | null): AnyRow => ({
	...row,
	record: Struct.pick(valuesOf(row.record), Object.keys(known?.record ?? {})) as AnyRow['record']
});

export const readSince = (resource: AnyResource, former: AnyRow, newest: AnyRow): AnyRow => {
	const [asked = NaN, now = NaN] = [former, newest].map(({ record }) =>
		Number(valuesOf(record)[revisionIn(resource, record) ?? ''])
	);
	const read = Object.keys(newest.record).filter(
		(id) => !(id in former.record) && (newest.seenAt?.[id] ?? now) >= asked
	);
	return read.length === 0
		? former
		: {
				...former,
				record: {
					...former.record,
					...Struct.pick(valuesOf(newest.record), read)
				},
				labels: {
					...former.labels,
					...Struct.pick(newest.labels as Values, read)
				} as AnyRow['labels']
			};
};
