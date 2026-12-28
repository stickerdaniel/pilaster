import * as Equal from 'effect/Equal';
import { valuesOf, type AnyRow } from '../pages/kit.ts';
import type { Attempt } from '../resource/resource-queries.ts';
import type { Cell, Cells, Told, TypedCell } from './cells.ts';

type Lifted = NonNullable<Cells['lifted']>;

type Of = Pick<Cell, 'resource' | 'id'>;

const recordOf = ({ resource, id }: Of) => `${resource} ${id}`;
const isInRecord = (one: Of, other: Of) => recordOf(one) === recordOf(other);
const isSame = (one: TypedCell, other: TypedCell) =>
	isInRecord(one, other) && one.field === other.field;

const standsAs = (told: Told | null): Cell['stands'] =>
	told === null ? 'waiting' : told.theirs ? 'taken' : 'refused';

const isOpen = ({ stands }: Cell) => stands === 'waiting' || stands === 'sending';

export const lifted = (cells: Cells, { row, ...lifted }: Lifted): Cells => {
	const open = cells.all.findLast((cell) => cell.move && isOpen(cell) && isInRecord(cell, lifted));
	return { ...cells, lifted: { ...lifted, row: open?.row ?? row } };
};

export const typed = (cells: Cells, cell: TypedCell): Cells => {
	const before = cells.all.filter((each) => isSame(each, cell));
	const open = before.findLast(isOpen);
	const turn = cells.turns + 1;
	const next: Cell = {
		...cell,
		row: open?.row ?? cell.row,
		turn,
		stands: standsAs(cell.told),
		late: false,
		attempt: null
	};
	const kept = cells.all.filter((each) => !before.includes(each) || each.stands === 'sending');
	return { ...cells, turns: turn, all: [...kept, next] };
};

export const sendNext = (cells: Cells) => {
	const busy = new Set(
		cells.all.filter(({ stands }) => stands === 'sending').map((cell) => recordOf(cell))
	);
	const sent: Cell[] = [];
	for (const cell of cells.all) {
		if (cell.stands !== 'waiting' || busy.has(recordOf(cell))) continue;
		busy.add(recordOf(cell));
		sent.push({ ...cell, stands: 'sending' });
	}
	const now = new Map(sent.map((cell) => [cell.turn, cell]));
	return { cells: { ...cells, all: cells.all.map((cell) => now.get(cell.turn) ?? cell) }, sent };
};

const newerThan = (cells: Cells, sent: Cell) =>
	cells.all.find((cell) => cell.stands === 'waiting' && isSame(cell, sent));

const instead = (cells: Cells, sent: Cell, next: readonly Cell[]): Cells => ({
	...cells,
	all: cells.all.flatMap((cell) => (cell.turn === sent.turn ? next : [cell]))
});

const holds = ({ record }: AnyRow, field: string) => valuesOf(record)[field];

const fieldsOf = ({ field, move }: TypedCell) => (move ? Object.keys(move.values) : [field]);

export const saved = (
	cells: Cells,
	sent: Cell,
	row: AnyRow,
	isTold: (field: string) => boolean = () => true
): Cells => {
	const own = fieldsOf(sent);
	const after = (before: AnyRow, fields: readonly string[]) =>
		fields.every(
			(id) => own.includes(id) || (isTold(id) && Equal.equals(holds(row, id), holds(before, id)))
		)
			? row
			: before;
	const { lifted } = cells;
	const next = instead(
		cells,
		sent,
		newerThan(cells, sent) ? [] : [{ ...sent, row, stands: 'saved' }]
	);
	return {
		...next,
		lifted:
			lifted && isInRecord(lifted, sent)
				? { ...lifted, row: after(lifted.row, lifted.fields) }
				: lifted,
		all: next.all.map((cell) =>
			cell.stands === 'waiting' && isInRecord(cell, sent)
				? { ...cell, row: after(cell.row, fieldsOf(cell)) }
				: cell
		)
	};
};

export const refused = (cells: Cells, sent: Cell, told: Told, row: AnyRow): Cells => {
	const newer = newerThan(cells, sent);
	if (!newer) return instead(cells, sent, [{ ...sent, row, told, stands: standsAs(told) }]);
	const isNews = told.theirs !== null || (sent.move !== undefined && row !== sent.row);
	const next = isNews ? { ...newer, row, told, stands: standsAs(told) } : { ...newer, row };
	return instead(instead(cells, sent, []), newer, [next]);
};

export const unanswered = (cells: Cells, sent: Cell, attempt: Attempt) => {
	const again = { ...sent, attempt, late: true };
	return { cells: instead(cells, sent, [again]), again };
};

export const resent = (cells: Cells, turn: number): Cells => ({
	...cells,
	all: cells.all.map((cell) =>
		cell.turn === turn ? { ...cell, stands: 'waiting', told: null } : cell
	)
});

export const without = (cells: Cells, turn: number): Cells => ({
	...cells,
	all: cells.all.filter((cell) => cell.turn !== turn)
});
