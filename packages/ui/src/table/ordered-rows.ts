import type { View } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import {
	SortableList,
	SortableListHandle,
	SortableListStatus,
	SortableRow,
	SortableRows,
	type TableBody,
	type TableRow
} from '#repo/components/internal';
import { DragByHandle } from '../pages/drag-by-handle.ts';

export interface Move {
	readonly id: string;
	readonly name: string;
	readonly after: string | null;
	readonly before: string | null;
	readonly leaves: boolean;
}

export const isAway = (
	rows: ReadonlyArray<{ readonly id: string }>,
	{ after, before }: Pick<Move, 'after' | 'before'>
) => !rows.some(({ id }) => id === after || id === before);

type Tr<Msg> = ReturnType<typeof TableRow<Msg>>;

export interface OrderDrawing<Msg, R, Row> {
	readonly body: ReturnType<typeof TableBody<Msg>>;
	readonly around: (rows: View.Content<Msg, unknown>) => View.Content<Msg, unknown>;
	readonly row: (
		row: Row,
		position: number,
		place: (tr: Tr<Msg>) => Tr<Msg>,
		handle: View.Content<Msg>
	) => View.Content<Msg, R>;
}

export const inOrder = <Row extends { readonly id: string }>(
	rows: readonly Row[],
	moves: readonly Move[]
): readonly Row[] =>
	moves.reduce((rows, { id, after, before, leaves }) => {
		const row = rows.find((row) => row.id === id);
		if (!row) return rows;
		const others = rows.filter((other) => other !== row);
		const above = others.findIndex((other) => other.id === after);
		const below = others.findIndex((other) => other.id === before);
		if (above < 0 && below < 0) return leaves ? others : rows;
		return others.toSpliced(above < 0 ? below : above + 1, 0, row);
	}, rows);

export const orderedRows = <Msg, R, Row extends { readonly id: string }>(
	h: Html.H<Msg>,
	{
		rows,
		first,
		total,
		nameOf,
		onMoved
	}: {
		readonly rows: readonly Row[];
		readonly first: number;
		readonly total: number;
		readonly nameOf: (row: Row) => string;
		readonly onMoved: (move: Move) => Msg;
	},
	{ body, around, row: draw }: OrderDrawing<Msg, R, Row>
) => {
	const nameFor = (id: string) => {
		const row = rows.find((row) => row.id === id);
		return row ? nameOf(row) : '';
	};
	return SortableList(h, {
		key: 'order',
		props: { items: rows.map(({ id }) => id), disabled: rows.length < 2 },
		onEmit: ({ from, to }) => {
			const row = rows[from];
			const others = rows.filter((other) => other !== row);
			return onMoved({
				leaves: false,
				id: row?.id ?? '',
				name: row ? nameOf(row) : '',
				after: others[to - 1]?.id ?? null,
				before: others[to]?.id ?? null
			});
		},
		view: (list) =>
			h.div.class('contents').children(
				around(
					SortableRows(list, body).children(
						rows.map((row, position) =>
							draw(
								row,
								position,
								(tr) => SortableRow(list, row.id, tr).onMount(DragByHandle()) as Tr<Msg>,
								SortableListHandle(h, list, {
									id: row.id,
									label: `Move ${nameOf(row)}`,
									class: 'size-8 pointer-coarse:after:-inset-1.5'
								})
							)
						)
					)
				),
				SortableListStatus(h, list, ({ _tag, id, position }) => {
					const place = `number ${first + position - 1} of ${total}`;
					const name = nameFor(id);
					if (_tag === 'PickedUp')
						return `${name} lifted from ${place}. The arrows move it, Enter places it, Escape puts it back.`;
					if (_tag === 'Cancelled') return `${name} is back at ${place}.`;
					if (_tag === 'Dropped') return `${name} is now ${place}.`;
					return `${name} will go to ${place}.`;
				})
			)
	});
};
