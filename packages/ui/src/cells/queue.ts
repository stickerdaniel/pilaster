import * as Equal from 'effect/Equal';
import { valuesOf, type AnyRow } from '../pages/kit.ts';
import type { Attempt } from '../resource/resource-queries.ts';
import type { Cell, Cells, Told, TypedCell } from './cells.ts';

type Of = Pick<Cell, 'resource' | 'id'>;

const recordOf = ({ resource, id }: Of) => `${resource} ${id}`;
const isInRecord = (one: Of, other: Of) => recordOf(one) === recordOf(other);
const isSame = (one: TypedCell, other: TypedCell) =>
	isInRecord(one, other) && one.field === other.field;

const standsAs = (told: Told | null): Cell['stands'] =>
	told === null ? 'waiting' : told.theirs ? 'taken' : 'refused';

export const typed = (cells: Cells, cell: TypedCell): Cells => {
	const before = cells.all.filter((each) => isSame(each, cell));
	const open = before.findLast(({ stands }) => stands === 'waiting' || stands === 'sending');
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

export const saved = (cells: Cells, sent: Cell, row: AnyRow): Cells => {
	const next = instead(
		cells,
		sent,
		newerThan(cells, sent) ? [] : [{ ...sent, row, stands: 'saved' }]
	);
	return {
		...next,
		all: next.all.map((cell) => {
			if (cell.stands !== 'waiting' || !isInRecord(cell, sent)) return cell;
			const isUntouched = Equal.equals(holds(row, cell.field), holds(cell.row, cell.field));
			return isSame(cell, sent) || isUntouched ? { ...cell, row } : cell;
		})
	};
};

export const refused = (cells: Cells, sent: Cell, told: Told, row: AnyRow): Cells => {
	const newer = newerThan(cells, sent);
	if (!newer) return instead(cells, sent, [{ ...sent, row, told, stands: standsAs(told) }]);
	const next = told.theirs ? { ...newer, row, told, stands: standsAs(told) } : { ...newer, row };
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
