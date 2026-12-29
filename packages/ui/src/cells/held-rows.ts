import type { AnyRow } from '../pages/kit.ts';
import { longestRun } from '../table/longest-run.ts';
import type { CellSpot } from './cells.ts';

export interface Row extends AnyRow {
	readonly id: string;
}

export interface Held {
	readonly at: string;
	readonly seen: number;
	readonly rows: readonly Row[];
	readonly edited: readonly CellSpot[];
}

interface Fresh {
	readonly rows: readonly Row[];
	readonly near: ReadonlySet<string>;
	readonly narrows: (field: string) => boolean;
	readonly now: (row: Row) => Row | null;
	readonly open: string | undefined;
	readonly isLong: boolean;
}

export interface Standing {
	readonly rows: readonly Row[];
	readonly moved: number;
	readonly unfit: ReadonlySet<string>;
}

const besideFresh = (
	{ rows, edited }: Held,
	{ open }: Fresh,
	fresh: ReadonlyMap<string, unknown>
) => {
	const stays = new Set([...edited.map(({ id }) => id), open]);
	const isAway = ({ id }: Row) => !fresh.has(id) && stays.has(id);
	return new Set(
		rows.flatMap((row, index) => {
			if (!isAway(row)) return [];
			const above = rows.slice(0, index).findLast((each) => !isAway(each));
			const below = rows.slice(index + 1).find((each) => !isAway(each));
			return [above, below].some((each) => each && fresh.has(each.id)) ? [row.id] : [];
		})
	);
};

const withNew = (
	shown: readonly Row[],
	rows: readonly Row[],
	inPlace: ReadonlySet<string>
): readonly Row[] => {
	const known = new Set(shown.map(({ id }) => id));
	const behind = new Map<string, Row[]>();
	let above = '';
	for (const row of rows) {
		if (inPlace.has(row.id)) above = row.id;
		if (!known.has(row.id)) behind.set(above, [...(behind.get(above) ?? []), row]);
	}
	const starts = shown.flatMap(({ id }, index) => (inPlace.has(id) ? [index] : []));
	return [
		...(behind.get('') ?? []),
		...shown.slice(0, starts[0]),
		...starts.flatMap((start, nth) => [
			...shown.slice(start, starts[nth + 1]),
			...(behind.get(shown[start]?.id ?? '') ?? [])
		])
	];
};

export const standing = (held: Held, read: Fresh): Standing => {
	const { rows, near, narrows, now, isLong } = read;
	const fresh = new Map(rows.map((row, place) => [row.id, { row, place }]));
	const beside = isLong ? besideFresh(held, read, fresh) : undefined;
	const shown = held.rows.flatMap(
		(row) => fresh.get(row.id)?.row ?? (!beside || beside.has(row.id) ? now(row) : null) ?? []
	);
	const places = shown.flatMap(({ id }) => fresh.get(id)?.place ?? []);
	const run = longestRun(places);
	const gone = new Map(
		held.edited.filter(({ id }) => !fresh.has(id)).map(({ id }) => [id, new Set<string>()])
	);
	for (const { id, field } of held.edited) gone.get(id)?.add(field);
	const isShown = new Set(shown.map(({ id }) => id));
	const absent = [...gone].filter(([id]) => isShown.has(id));
	const unfit = absent.filter(([id, fields]) => !near.has(id) && [...fields].some(narrows));
	const inPlace = new Set(run.map((at) => rows[places[at] ?? 0]?.id ?? ''));
	return {
		rows: isLong ? withNew(shown, rows, inPlace) : shown,
		moved: places.length - run.length + absent.length - unfit.length,
		unfit: new Set(unfit.map(([id]) => id))
	};
};

export const withMissing = (
	rows: readonly Row[],
	missing: ReadonlyArray<{ readonly row: Row; readonly index: number }>
) =>
	missing
		.filter(({ row }, index) => missing.findIndex((each) => each.row.id === row.id) === index)
		.filter(({ row }) => !rows.some(({ id }) => id === row.id))
		.toSorted((one, other) => one.index - other.index)
		.reduce<readonly Row[]>((all, { row, index }) => all.toSpliced(index, 0, row), rows);
