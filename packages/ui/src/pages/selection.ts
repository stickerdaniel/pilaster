import * as Schema from 'effect/Schema';
import { Chosen } from '#repo/core/internal';
import { PartsOfImport } from './importing.ts';

const MOST = 1000;
const NAMED = 3;

export const Named = Schema.Struct({ id: Schema.String, title: Schema.String });
type Named = typeof Named.Type;

export const Many = Schema.Struct({
	count: Schema.Int,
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
	ticked: Schema.Array(Schema.Struct({ ...Named.fields, at: Schema.String })),
	last: Schema.NullOr(Schema.String),
	refused: Schema.Boolean,
	ended: Schema.Array(Schema.String)
});
export type Selection = typeof Selection.Type;

export interface PageOfRows {
	readonly at: string;
	readonly rows: ReadonlyArray<Named & { readonly row: string }>;
	readonly near: ReadonlySet<string>;
}

export const NOTHING: Selection = {
	under: '',
	everything: false,
	ticked: [],
	last: null,
	refused: false,
	ended: []
};

export const cleared = ({ under, ended }: Selection): Selection => ({ ...NOTHING, under, ended });

export const allOf = (selection: Selection): Selection => ({
	...cleared(selection),
	everything: true
});

const nowUnder = (selection: Selection, under: string) =>
	selection.under === under ? selection : { ...cleared(selection), under };

const tick = (
	selection: Selection,
	{ at, rows }: Pick<PageOfRows, 'at' | 'rows'>,
	ticked: boolean,
	last: string | null
): Selection => {
	const touched = new Map(rows.map(({ id, title }) => [id, { id, title, at }]));
	const others = selection.ticked.filter(({ id }) => !touched.has(id));
	const next = ticked ? [...others, ...touched.values()] : others;
	return next.length > MOST
		? { ...selection, refused: true }
		: { ...selection, ticked: next, last, refused: false };
};

export const pagePicked = (selection: Selection, page: PageOfRows, ticked: boolean) =>
	tick(selection, page, ticked, null);

export const rowPicked = (
	selection: Selection,
	{ at, rows }: PageOfRows,
	{ row, range }: { readonly row: string; readonly range: boolean }
) => {
	const [here, last] = [row, selection.last].map((sought) =>
		rows.findIndex((each) => each.row === sought)
	) as [number, number];
	const isTicked = selection.ticked.some(({ id }) => id === rows[here]?.id);
	const from = range && last >= 0 ? last : here;
	const picked = rows.slice(Math.min(from, here), Math.max(from, here) + 1);
	return tick(selection, { at, rows: picked }, !isTicked, row);
};

const afterRun = (selection: Selection, { id, ids, again, shown }: EndedRun): Selection => {
	const ended = [...selection.ended, id];
	if (shown !== null || (ids === null && selection.everything))
		return { ...cleared(selection), ended, ticked: again.map((row) => ({ ...row, at: '' })) };
	if (ids === null) return { ...selection, ended };
	const done = new Set(ids);
	for (const { id } of again) done.delete(id);
	return { ...selection, ended, ticked: selection.ticked.filter(({ id }) => !done.has(id)) };
};

const seenOn = (selection: Selection, { at, rows, near }: PageOfRows): Selection => {
	const here = new Set(rows.map(({ id }) => id));
	const isGone = (row: Selection['ticked'][number]) =>
		row.at === at && !here.has(row.id) && !near.has(row.id);
	const hasMoved = (row: Selection['ticked'][number]) => row.at !== at && here.has(row.id);
	return selection.ticked.some((row) => isGone(row) || hasMoved(row))
		? {
				...selection,
				ticked: selection.ticked.flatMap((row) =>
					isGone(row) ? [] : [hasMoved(row) ? { ...row, at } : row]
				)
			}
		: selection;
};

export const followed = (
	selection: Selection,
	{
		under,
		ended,
		page
	}: {
		readonly under: string;
		readonly ended: readonly EndedRun[];
		readonly page: PageOfRows | undefined;
	}
) => {
	const settled = ended
		.filter(({ id }) => !selection.ended.includes(id))
		.reduce(afterRun, nowUnder(selection, under));
	return page ? seenOn(settled, page) : settled;
};

export const countOf = ({ everything, ticked }: Selection, total: number | undefined) =>
	everything ? (total ?? 0) : ticked.length;

const isEmpty = ({ everything, ticked }: Selection) => !everything && ticked.length === 0;

export const isEmptied = (before: Selection, after: Selection) =>
	before.under === after.under && !isEmpty(before) && isEmpty(after);

export const manyOf = (
	selection: Selection,
	{
		search,
		filters,
		lens
	}: { readonly search: string; readonly filters: object; readonly lens?: string },
	total: number | undefined,
	shown: readonly Named[]
): Many => {
	const { everything, ticked } = selection;
	return {
		count: countOf(selection, total),
		names: (everything ? shown : ticked).slice(0, NAMED).map(({ title }) => title),
		chosen: (everything
			? { search, filters, ...(lens !== undefined && { lens }) }
			: { ids: ticked.map(({ id }) => id) }) as Chosen
	};
};

export const REFUSED = `An action takes ${MOST.toLocaleString('en')} ticked rows.`;
