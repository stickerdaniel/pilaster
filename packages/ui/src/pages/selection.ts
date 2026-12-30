import * as Schema from 'effect/Schema';
import { Chosen, type Noun } from '#repo/core/internal';
import { PartsOfImport } from './importing.ts';

const MOST = 1000;
const NAMED = 3;

export const Named = Schema.Struct({ id: Schema.String, title: Schema.String });
type Named = typeof Named.Type;

const SAID = {
	refused: `An action takes up to ${MOST.toLocaleString('en')} ticked rows, or all but ${MOST.toLocaleString('en')}.`,
	alone: 'Took this row alone. The first one is no longer loaded, so Shift starts here.'
};
const begun = (words: string) => `${words.charAt(0).toUpperCase()}${words.slice(1)}`;

export const Many = Schema.Struct({
	count: Schema.NullOr(Schema.Int),
	upTo: Schema.optionalKey(Schema.Int),
	rows: Schema.optionalKey(Schema.Struct({ said: Schema.String, areOwn: Schema.Boolean })),
	names: Schema.Array(Schema.String),
	chosen: Chosen
});
export type Many = typeof Many.Type;

export const EndedRun = Schema.Struct({
	id: Schema.String,
	ids: Schema.NullOr(Schema.Array(Schema.String)),
	again: Schema.Array(Named),
	shown: Schema.NullOr(Schema.Literals(['active', 'archived', 'any']))
});
export type EndedRun = typeof EndedRun.Type;

export const OnPage = {
	resource: Schema.String,
	opener: Schema.String,
	page: Schema.String
};
export const GoingRun = Schema.Struct({
	...OnPage,
	id: Schema.String,
	action: Schema.String,
	count: Schema.NullOr(Schema.Int),
	ids: Schema.NullOr(Schema.Array(Schema.String)),
	parts: Schema.optionalKey(PartsOfImport)
});
export type GoingRun = typeof GoingRun.Type;
export const EndedOnPage = Schema.Struct({ ...OnPage, ...EndedRun.fields });

export const Selection = Schema.Struct({
	under: Schema.String,
	everything: Schema.Boolean,
	marked: Schema.Array(Schema.Struct({ ...Named.fields, row: Schema.String, at: Schema.String })),
	last: Schema.NullOr(Schema.String),
	says: Schema.NullOr(Schema.Literals(['refused', 'alone'])),
	ended: Schema.Array(Schema.String)
});
export type Selection = typeof Selection.Type;

export interface PageOfRows {
	readonly at: string;
	readonly rows: ReadonlyArray<Named & { readonly row: string }>;
	readonly near: ReadonlySet<string>;
}

export interface Nouns {
	readonly rows: Noun;
	readonly records: Noun;
	readonly areOwn: boolean;
}

export interface InSight {
	readonly rows: readonly Named[];
	readonly isWhole: boolean;
	readonly total: number | undefined;
	readonly without: number | null | undefined;
}

export const NOTHING: Selection = {
	under: '',
	everything: false,
	marked: [],
	last: null,
	says: null,
	ended: []
};

export const cleared = ({ under, ended }: Selection): Selection => ({ ...NOTHING, under, ended });

export const allOf = (selection: Selection): Selection => ({
	...cleared(selection),
	everything: true
});

const nowUnder = (selection: Selection, under: string) =>
	selection.under === under ? selection : { ...cleared(selection), under };

const recordsIn = (rows: readonly Named[]): readonly Named[] => [
	...new Map(rows.map(({ id, title }) => [id, { id, title }])).values()
];

export const isTickedIn = ({ everything, marked }: Selection) => {
	const ids = new Set(marked.map(({ id }) => id));
	return (id: string) => ids.has(id) !== everything;
};

export const rowPicked = (
	selection: Selection,
	{ at, rows }: PageOfRows,
	{ row, range }: { readonly row: string; readonly range: boolean }
): Selection => {
	const [here, last] = [row, selection.last].map((sought) =>
		rows.findIndex((each) => each.row === sought)
	) as [number, number];
	const isAlone = range && selection.last !== null && last < 0;
	const from = range && last >= 0 ? last : here;
	const touched = new Set(
		rows.slice(Math.min(from, here), Math.max(from, here) + 1).map(({ id }) => id)
	);
	const isMarked = selection.marked.some(({ id }) => id === rows[here]?.id);
	const marked = [
		...selection.marked.filter(({ id }) => !touched.has(id)),
		...(isMarked ? [] : rows.filter(({ id }) => touched.has(id)).map((each) => ({ ...each, at })))
	];
	return recordsIn(marked).length > MOST
		? { ...selection, says: 'refused' }
		: { ...selection, marked, last: row, says: isAlone ? 'alone' : null };
};

const afterRun = (selection: Selection, { id, ids, again, shown }: EndedRun): Selection => {
	const ended = [...selection.ended, id];
	if (shown !== null || (ids === null && selection.everything))
		return {
			...cleared(selection),
			ended,
			marked: again.map((record) => ({ ...record, row: record.id, at: '' }))
		};
	if (ids === null || selection.everything) return { ...selection, ended };
	const done = new Set(ids);
	for (const { id } of again) done.delete(id);
	return { ...selection, ended, marked: selection.marked.filter(({ id }) => !done.has(id)) };
};

const seenOn = (selection: Selection, { at, rows, near }: PageOfRows): Selection => {
	const { everything, marked } = selection;
	const ids = new Set(marked.map(({ id }) => id));
	const found = rows.filter(({ id }) => ids.has(id));
	const here = new Set(found.map(({ row }) => row));
	const records = new Set(found.map(({ id }) => id));
	const kept = marked.flatMap((each) => {
		if (here.has(each.row)) return [each.at === at ? each : { ...each, at }];
		const isGone = each.at === '' ? records.has(each.id) : each.at === at && !near.has(each.row);
		return isGone && !everything ? [] : [each];
	});
	const known = new Set(kept.map(({ row }) => row));
	const next = [
		...kept,
		...found.filter(({ row }) => !known.has(row)).map((each) => ({ ...each, at }))
	];
	const isSame =
		next.length === marked.length && next.every((each, index) => each === marked[index]);
	return isSame ? selection : { ...selection, marked: next };
};

const isEmpty = ({ everything, marked }: Selection) => !everything && marked.length === 0;

export const isNone = (selection: Selection, { rows, isWhole, total, without }: InSight) => {
	if (!selection.everything) return isEmpty(selection);
	const counted = selection.marked.length > 0 ? without : total;
	return (counted === 0 || isWhole) && !rows.some(({ id }) => isTickedIn(selection)(id));
};

const countOf = ({ everything, marked }: Selection, { total, without }: InSight) => {
	if (!everything) return marked.length;
	if (marked.length === 0) return total ?? null;
	if (without !== undefined) return without;
	return total === undefined ? null : Math.max(total - marked.length, 0);
};

export const followed = (
	selection: Selection,
	{
		under,
		ended,
		page,
		seen
	}: {
		readonly under: string;
		readonly ended: readonly EndedRun[];
		readonly page: PageOfRows | undefined;
		readonly seen: InSight;
	}
) => {
	const settled = ended
		.filter(({ id }) => !selection.ended.includes(id))
		.reduce(afterRun, nowUnder(selection, under));
	if (!page) return settled;
	const next = seenOn(settled, page);
	return next.marked.length > 0 && isNone(next, seen) ? cleared(next) : next;
};

export const isEmptied = (before: Selection, after: Selection) =>
	before.under === after.under && !isEmpty(before) && isEmpty(after);

export const boxFor = (selection: Selection, seen: InSight): 'none' | 'some' | 'ticked' => {
	if (isNone(selection, seen)) return 'none';
	return (countOf(selection, seen) ?? 0) < (seen.total ?? 0) ? 'some' : 'ticked';
};

export const exceptIn = ({ everything, marked }: Selection) =>
	everything ? recordsIn(marked).map(({ id }) => id) : [];

const numberOf = (count: number, { one, other }: Noun) =>
	`${count.toLocaleString('en')} ${count === 1 ? one : other}`;

export const rowsOf = (selection: Selection, seen: InSight, nouns: Nouns) => {
	const { rows, records, areOwn } = nouns;
	const count = countOf(selection, seen);
	if (count !== null)
		return `${count.toLocaleString('en')} selected ${count === 1 ? rows.one : rows.other}`;
	const out = exceptIn(selection).length;
	if (out === 0) return `all ${rows.other}`;
	return `all ${rows.other} but ${areOwn ? `those of ${numberOf(out, records)}` : out.toLocaleString('en')}`;
};

export const footOf = (selection: Selection, seen: InSight, nouns: Nouns) => {
	if (selection.says) return SAID[selection.says];
	const count = countOf(selection, seen);
	return count === null
		? begun(rowsOf(selection, seen, nouns))
		: `${count.toLocaleString('en')} of ${Math.max(count, seen.total ?? 0).toLocaleString('en')} ${nouns.rows.other} selected`;
};

export const takenBy = (selection: Selection, seen: InSight, { areOwn }: Nouns) => {
	if (!selection.everything) return recordsIn(selection.marked).length;
	return areOwn ? null : countOf(selection, seen);
};

export const manyOf = (
	selection: Selection,
	asked: { readonly search: string; readonly filters: object; readonly lens?: string },
	seen: InSight,
	nouns: Nouns
): Many => {
	const { everything, marked } = selection;
	const isTicked = isTickedIn(selection);
	const ticked = recordsIn(everything ? seen.rows.filter(({ id }) => isTicked(id)) : marked);
	const except = exceptIn(selection);
	const isCounting = except.length > 0 && seen.without === undefined;
	const count = isCounting ? null : takenBy(selection, seen, nouns);
	const told = isCounting ? { ...seen, without: null } : seen;
	return {
		count,
		...(isCounting && seen.total !== undefined && { upTo: seen.total }),
		...(count === null && {
			rows: { said: begun(rowsOf(selection, told, nouns)), areOwn: nouns.areOwn }
		}),
		names: ticked.slice(0, NAMED).map(({ title }) => title),
		chosen: (everything
			? { ...asked, ...(except.length > 0 && { except }) }
			: { ids: ticked.map(({ id }) => id) }) as Chosen
	};
};
