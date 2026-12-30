import * as Schema from 'effect/Schema';
import { SavedView } from '#repo/core/internal';
import { isSameFilter } from './view-store.ts';

const { search, filters, sort } = SavedView.fields;
export const Whole = Schema.Struct({
	search,
	filters,
	sort,
	columns: Schema.Array(Schema.String)
});
export type Whole = typeof Whole.Type;

export const Line = Schema.Struct({
	key: Schema.String,
	isMine: Schema.Boolean,
	isTheirs: Schema.Boolean,
	title: Schema.String,
	theirs: Schema.String,
	mine: Schema.String,
	lost: Schema.String
});
export type Line = typeof Line.Type;

export interface Difference {
	readonly key: string;
	readonly isMine: boolean;
	readonly isTheirs: boolean;
}

const SETTINGS = ['search', 'sort', 'columns'] as const;
const FILTER = 'filter ';

export const filterIn = (key: string) =>
	key.startsWith(FILTER) ? key.slice(FILTER.length) : undefined;

const isSameList = (a: readonly string[], b: readonly string[]) =>
	a.length === b.length && a.every((id) => b.includes(id));

const isSameSort = (a: SavedView['sort'], b: SavedView['sort']) =>
	a?.by === b?.by && a?.descending === b?.descending;

const isSame = (key: string, a: Whole, b: Whole) => {
	const field = filterIn(key);
	if (field !== undefined) return isSameFilter(a.filters[field], b.filters[field]);
	if (key === 'columns') return isSameList(a.columns, b.columns);
	return key === 'sort' ? isSameSort(a.sort, b.sort) : a.search.trim() === b.search.trim();
};

export const mergeOf = (sides: {
	readonly opened: Whole;
	readonly saved: Whole;
	readonly mine: Whole;
}) => {
	const { opened, saved, mine } = sides;
	const fields = new Set(Object.values(sides).flatMap(({ filters }) => Object.keys(filters)));
	const keys = [...[...fields].map((field) => `${FILTER}${field}`), ...SETTINGS];
	const all = keys.map((key) => ({
		key,
		isMine: !isSame(key, opened, mine),
		isTheirs: !isSame(key, opened, saved)
	}));
	const differences: readonly Difference[] = all.filter(({ key }) => !isSame(key, saved, mine));
	return {
		differences,
		isAsked: differences.some(({ isMine, isTheirs }) => isMine && isTheirs),
		hasMine: differences.some(({ isMine }) => isMine),
		hasTheirs: differences.some(({ isMine }) => !isMine)
	};
};

export const mergedWith = (saved: Whole, mine: Whole, taken: readonly string[]): Whole => {
	const from = (key: string) => (taken.includes(key) ? mine : saved);
	const fields = new Set([...Object.keys(saved.filters), ...Object.keys(mine.filters)]);
	return {
		search: from('search').search,
		sort: from('sort').sort,
		columns: from('columns').columns,
		filters: Object.fromEntries(
			[...fields].flatMap((field) => {
				const values = from(`${FILTER}${field}`).filters[field];
				return values && values.length > 0 ? [[field, values]] : [];
			})
		)
	};
};
