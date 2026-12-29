import * as Equal from 'effect/Equal';
import * as Struct from 'effect/Struct';
import { valuesOf, type AnyRow } from '../pages/kit.ts';
import type { Attempt } from '../resource/resource-queries.ts';
import { isOpen, movedBy, type Cell, type Cells, type Told, type TypedCell } from './cells.ts';

type Lifted = NonNullable<Cells['lifted']>;

type Of = Pick<Cell, 'resource' | 'id'>;

const recordOf = ({ resource, id }: Of) => `${resource} ${id}`;
export const isInRecord = (one: Of, other: Of) => recordOf(one) === recordOf(other);
const isSame = (one: TypedCell, other: TypedCell) =>
	isInRecord(one, other) && one.field === other.field;

const standsAs = (told: Told | null): Cell['stands'] =>
	told === null ? 'waiting' : told.theirs ? 'taken' : 'refused';

export const lifted = (cells: Cells, { row, ...lifted }: Lifted): Cells => {
	const open = cells.all.findLast((cell) => cell.move && isOpen(cell) && isInRecord(cell, lifted));
	return { ...cells, lifted: { ...lifted, row: open?.row ?? row } };
};

export const typed = (cells: Cells, cell: TypedCell): Cells => {
	const before = cells.all.filter((each) => isSame(each, cell));
	const open = before.findLast(isOpen);
	const turn = cells.turns + 1;
	const waits = open?.stands === 'waiting' ? open.move : undefined;
	const next: Cell = {
		...cell,
		...(cell.move &&
			waits && {
				move: {
					...cell.move,
					values: { ...waits.values, ...cell.move.values },
					labels: { ...waits.labels, ...cell.move.labels }
				}
			}),
		row: open?.row ?? cell.row,
		turn,
		stands: standsAs(cell.told),
		late: false,
		attempt: null,
		before: open?.move ? movedBy(open.before ?? open.row, open.move) : null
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

export const changedBy = ({ field, move, row }: TypedCell) =>
	move
		? Object.keys(move.values).filter((id) => !Equal.equals(move.values[id], holds(row, id)))
		: [field];

export const saved = (
	cells: Cells,
	sent: Cell,
	row: AnyRow,
	after: (before: AnyRow) => AnyRow
): Cells => {
	const { lifted } = cells;
	const next = instead(
		cells,
		sent,
		newerThan(cells, sent) ? [] : [{ ...sent, row, stands: 'saved' }]
	);
	return {
		...next,
		lifted: lifted && isInRecord(lifted, sent) ? { ...lifted, row: after(lifted.row) } : lifted,
		all: next.all.map((cell) =>
			cell.stands === 'waiting' && isInRecord(cell, sent) ? { ...cell, row: after(cell.row) } : cell
		)
	};
};

export const refused = (cells: Cells, sent: Cell, told: Told, row: AnyRow): Cells => {
	const newer = newerThan(cells, sent);
	if (!newer) return instead(cells, sent, [{ ...sent, row, told, stands: standsAs(told) }]);
	const { move } = newer;
	const isLeftOut = move && changedBy(sent).some((id) => !(id in move.values));
	const isNews = told.theirs !== null || (move && (isLeftOut || row !== sent.row));
	const next = isNews
		? { ...newer, row, told, stands: standsAs(told) }
		: { ...newer, row, before: null };
	return instead(instead(cells, sent, []), newer, [next]);
};

export const unanswered = (cells: Cells, sent: Cell, attempt: Attempt) => {
	const again = { ...sent, attempt, late: true };
	return { cells: instead(cells, sent, [again]), again };
};

export const askedIn = (cells: Cells, sent: Cell): readonly string[] => {
	const newer = newerThan(cells, sent);
	return [...new Set([...changedBy(sent), ...(newer ? changedBy(newer) : [])])];
};

export const again = (cells: Cells, sent: Cell, row: AnyRow): Cells => {
	const newer = newerThan(cells, sent);
	const cell = newer ?? sent;
	const asked = askedIn(cells, sent);
	const next: Cell = {
		...cell,
		...(cell.move && {
			move: {
				...cell.move,
				values: Struct.pick({ ...sent.move?.values, ...cell.move.values }, asked),
				labels: Struct.pick({ ...sent.move?.labels, ...cell.move.labels }, asked)
			}
		}),
		row,
		stands: 'waiting',
		late: false,
		attempt: null
	};
	return newer ? instead(instead(cells, sent, []), newer, [next]) : instead(cells, sent, [next]);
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
