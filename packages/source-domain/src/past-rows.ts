import * as Schema from 'effect/Schema';
import { CHECKED, partsIn, TIMES, type RecordSchema } from '#repo/core/internal';
import type { Listed, Origin } from './origin.ts';
import { refuseNames } from './own-names.ts';
import { cellOf } from './paging.ts';
import type { AnyRecord } from './sight.ts';
import type { TableShape } from './store.ts';

export const LINK = '$link';
export const AT = '$at';
export const WHAT = '$what';
export const BY = '$by';
export const PERSON = '$person';

export const TODAY = 'today';
export const ENDED = 'ended';
export const TOLD = ['added', 'updated', 'removed'] as const;
export type Told = (typeof TOLD)[number];

const SEQ_DIGITS = 9;
export const SEQ_LENGTH = SEQ_DIGITS + 1;

export const pastIdOf = (link: string, seq: number) =>
	`${link}:${String(seq).padStart(SEQ_DIGITS, '0')}`;

export const deletedWith = (row: { readonly id: string }) => {
	if (cellOf(row, WHAT) === ENDED) return undefined;
	return String(cellOf(row, LINK) ?? row.id);
};

const OWN = {
	[LINK]: Schema.String,
	[AT]: Schema.Number,
	[WHAT]: Schema.Literals([...TOLD, TODAY, ENDED]),
	[BY]: Schema.NullOr(Schema.String),
	[PERSON]: Schema.NullOr(Schema.String)
};

const mayLack = (field: Schema.Constraint) =>
	Schema.NullOr((partsIn(field) ? field : Schema.toType(field)) as Schema.Codec<unknown>);

export const pastFieldsOf = ({ sighted }: Origin) =>
	Object.entries(sighted.schema.fields).filter(([field]) => !(field in TIMES));

export const pastShapeOf = ({ origin, past, resourceName }: Listed): TableShape | undefined => {
	const { aggregate, link } = origin;
	if (!link || !past) return undefined;
	const { between } = link;
	const fields = pastFieldsOf(origin);
	if (CHECKED) refuseNames(resourceName, Object.fromEntries(fields), Object.keys(OWN));
	const kept = fields.map(([field, schema]) => [
		field,
		field === 'id' || between.includes(field) ? schema : mayLack(schema)
	]);
	return {
		name: past.table,
		of: { aggregate: aggregate.aggregateName, resource: resourceName },
		schema: Schema.Struct({ ...Object.fromEntries(kept), ...OWN }) as unknown as RecordSchema,
		search: [],
		filters: [...between],
		sorts: [AT],
		by: LINK
	};
};

export const recordIn = (row: AnyRecord): AnyRecord => ({
	...Object.fromEntries(Object.entries(row).filter(([field]) => !(field in OWN))),
	id: String(row[LINK])
});
