import * as Schema from 'effect/Schema';
import * as Equal from 'effect/Equal';
import * as Struct from 'effect/Struct';
import type { Clash } from '#repo/components/internal';
import { availableAfter, mergedInto, type AnyResource } from '#repo/core/internal';
import type { Adding } from './adding.ts';
import type { AnyRow, Values } from './kit.ts';

export const SavedChange = Schema.Struct({
	resource: Schema.String,
	id: Schema.String,
	at: Schema.Number,
	record: Schema.NullOr(Schema.Record(Schema.String, Schema.Unknown)),
	labels: Schema.Record(Schema.String, Schema.UndefinedOr(Schema.String))
});
export type SavedChange = typeof SavedChange.Type;

export interface News {
	readonly adding?: Adding | undefined;
	readonly saved?: { readonly change: SavedChange; readonly stays: true };
	readonly answer?: { readonly _tag: string; readonly rejection?: unknown };
	readonly drafts?: Readonly<Record<string, string>>;
	readonly isUsed?: boolean;
}
export interface Nested {
	readonly depth: number;
	readonly begins: {
		readonly input: string;
		readonly draft: string;
		readonly label: string;
	} | null;
	readonly about: <Msg>(
		field: string,
		draft: string | undefined,
		busy: boolean,
		told: (news: News) => Msg
	) => { readonly clash: Clash<Msg> } | null;
}
const valuesOf = (record: object) => record as Values;
type Seen = NonNullable<AnyRow['seenAt']>;
interface Stored {
	readonly record: Values;
	readonly seenAt: Seen;
}

export const revisionIn = ({ update }: AnyResource, record: object) =>
	Object.values(update?.given ?? {}).find(
		(id): id is string => typeof id === 'string' && typeof valuesOf(record)[id] === 'number'
	);

const landed = (resource: AnyResource, { record, seenAt }: Stored, saved: Values): Stored => {
	const { fields } = resource.schema;
	const revision = revisionIn(resource, record) ?? '';
	const before = Number(record[revision]);
	const now = Number(saved[revision]);
	const news = Object.fromEntries(
		Object.entries(saved).filter(([id]) => !(now < (seenAt[id] ?? before)))
	);
	const missed = now - before > 1 ? Object.keys(fields).map((id) => [id, before]) : [];
	const merged = mergedInto(fields, record, news);
	const told = Object.keys(news).filter((id) => Equal.equals(merged[id], news[id]));
	const late = now < before ? told.map((id) => [id, now]) : [];
	return {
		record: { ...record, ...merged },
		seenAt: {
			...Struct.omit({ ...Object.fromEntries(missed), ...seenAt }, told),
			...Object.fromEntries(late)
		}
	};
};

export const sentFrom = (
	resource: AnyResource,
	{ record, seenAt = {} }: AnyRow,
	changed: readonly string[] = Object.keys(seenAt)
): AnyRow['record'] => {
	const revision = revisionIn(resource, record);
	const seen = changed.flatMap((id) => seenAt[id] ?? []);
	return revision === undefined || seen.length === 0
		? record
		: { ...record, [revision]: Math.min(...seen) };
};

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

export const goesOn = (
	resource: AnyResource,
	row: AnyRow,
	now: AnyRow,
	changed: readonly string[]
): boolean =>
	sentFrom(resource, row, changed) !== row.record &&
	sentFrom(resource, now, changed) === now.record &&
	changed.every((id) => Equal.equals(valuesOf(row.record)[id], valuesOf(now.record)[id]));

export const applySaved = <Each extends AnyRow>(
	resource: AnyResource,
	row: Each,
	saved: readonly SavedChange[]
): Each | null => {
	const own = saved.filter(({ id }) => id === row.record.id);
	if (own.length === 0) return row;
	if (own.some(({ record }) => record === null)) return null;
	const { record: now, seenAt } = own.reduce<Stored>(
		(stored, { record }) => landed(resource, stored, record ?? {}),
		{ record: { ...row.record }, seenAt: row.seenAt ?? {} }
	);
	const record = now as Each['record'];
	const labels = Object.assign({}, row.labels, ...own.map(({ labels }) => labels));
	return {
		...Struct.omit(row, ['seenAt']),
		...(Object.keys(seenAt).length > 0 && { seenAt }),
		record,
		labels,
		locked: undefined,
		available: availableAfter(resource, row.available, record)
	} as unknown as Each;
};
