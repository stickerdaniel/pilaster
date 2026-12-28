import type { AnyRow } from '../pages/kit.ts';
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
}

export interface Standing {
	readonly rows: readonly Row[];
	readonly moved: number;
	readonly unfit: ReadonlySet<string>;
}

const longestRun = (places: readonly number[]) => {
	const lengths: number[] = [];
	for (const [index, place] of places.entries())
		lengths.push(
			1 +
				Math.max(
					0,
					...lengths.filter((_, before) => before < index && (places[before] ?? 0) < place)
				)
		);
	return Math.max(0, ...lengths);
};

export const standing = (held: Held, { rows, near, narrows, now }: Fresh): Standing => {
	const fresh = new Map(rows.map((row, place) => [row.id, { row, place }]));
	const shown = held.rows.flatMap((row) => fresh.get(row.id)?.row ?? now(row) ?? []);
	const places = shown.flatMap(({ id }) => fresh.get(id)?.place ?? []);
	const gone = new Map(
		held.edited.filter(({ id }) => !fresh.has(id)).map(({ id }) => [id, new Set<string>()])
	);
	for (const { id, field } of held.edited) gone.get(id)?.add(field);
	const isShown = new Set(shown.map(({ id }) => id));
	const absent = [...gone].filter(([id]) => isShown.has(id));
	const unfit = absent.filter(([id, fields]) => !near.has(id) && [...fields].some(narrows));
	return {
		rows: shown,
		moved: places.length - longestRun(places) + absent.length - unfit.length,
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
