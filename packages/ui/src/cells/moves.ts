import type { CellSpot, To } from './cells.ts';

export interface Grid<Row extends { readonly id: string }> {
	readonly rows: readonly Row[];
	readonly fields: readonly string[];
	readonly stopsAt: (row: Row, field: string) => boolean;
}

const spotsIn = <Row extends { readonly id: string }>(
	{ rows, fields, stopsAt }: Grid<Row>,
	{ id, field }: CellSpot,
	to: To
) => {
	const isAlong = to === 'next' || to === 'before';
	const ordered = rows.flatMap((row) =>
		(isAlong ? fields : [field]).map((field) => ({ row, spot: { id: row.id, field } }))
	);
	const from = ordered.findIndex(({ spot }) => spot.id === id && spot.field === field);
	if (from === -1) return [];
	const isBack = to === 'above' || to === 'before';
	const ahead = isBack ? ordered.slice(0, from).toReversed() : ordered.slice(from + 1);
	return ahead.filter(({ row, spot }) => stopsAt(row, spot.field));
};

export const spotAfter = <Row extends { readonly id: string }>(
	grid: Grid<Row>,
	from: CellSpot,
	to: To
): CellSpot | undefined => spotsIn(grid, from, to)[0]?.spot;

export const spotAtEdge = <Row extends { readonly id: string }>(
	{ rows, stopsAt }: Grid<Row>,
	field: string,
	last: boolean
): CellSpot | undefined => {
	const row = (last ? rows.toReversed() : rows).find((row) => stopsAt(row, field));
	return row && { id: row.id, field };
};
