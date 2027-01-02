import { movedText, type Moved } from '#repo/components/internal';
import { copiedFrom, useIn, type AnyAction, type Calendar } from '#repo/core/internal';
import {
	isOpen,
	isRefused,
	movedBy,
	type Cell,
	type Cells,
	type Move,
	type TypedCell
} from '../cells/cells.ts';
import { filledWith } from '../cells/filled.ts';
import type { CalendarEntries } from './calendar-entries.ts';
import type { Room } from './calendar-rooms.ts';
import { NO_ROOM } from './calendar-state.ts';
import { valuesOf, type AnyRow, type Kit } from './kit.ts';

export type Moves = 'in time' | 'anywhere' | undefined;

export const calendarMovesOf = (
	kit: Kit,
	{ start, end, beside }: Calendar,
	{ roomIn }: CalendarEntries
) => {
	const { resourceName, schema } = kit.resource;
	const asked = kit.update ? Object.entries(kit.inputs(kit.update as AnyAction)) : [];
	const asksMore = asked.some(
		([id, { optional, within }]) => !optional && !((within?.of ?? id) in schema.fields)
	);

	const isCopied =
		beside !== undefined &&
		Object.keys(useIn(schema).derives).some((copy) => copiedFrom(schema, copy)?.[0] === beside);

	const movesOf = (row: AnyRow, person: string): Moves => {
		const offer = kit.updateOffer(row.available);
		if (asksMore || !offer || offer.reason !== undefined) return undefined;
		const isOpen = (field: string) =>
			kit.accessOf(field, person, valuesOf(row.record), row) === 'open';
		if (!isOpen(start) || !isOpen(end)) return undefined;
		return beside !== undefined && isOpen(beside) ? 'anywhere' : 'in time';
	};

	const ownIn = (cells: Cells | undefined): readonly Cell[] =>
		cells?.all.filter(({ resource, move }) => move && resource === resourceName) ?? [];

	const withMoves = (rows: ReadonlyMap<string, AnyRow>, cells: Cells | undefined) => {
		const moved = new Map(rows);
		for (const cell of ownIn(cells)) {
			const { id, move, row: begun } = cell;
			const drawn = moved.get(id);
			if (!drawn || !move || !isOpen(cell)) continue;
			moved.set(id, movedBy(drawn === rows.get(id) ? begun : drawn, move));
		}
		return moved;
	};

	const liftedFrom = (row: AnyRow) => ({
		resource: resourceName,
		id: row.record.id,
		row
	});

	const beginsIn = (cells: Cells | undefined, id: string) => {
		const lifted = cells?.lifted;
		if (lifted?.resource !== resourceName || lifted.id !== id) return undefined;
		const { row } = lifted;
		return { row, now: withMoves(new Map([[id, row]]), cells).get(id) ?? row };
	};

	const refusedIn = (cells: Cells | undefined) => ownIn(cells).findLast(isRefused);

	const isStoredIn = (rows: ReadonlyMap<string, AnyRow>, { id, move }: Cell) => {
		const row = rows.get(id);
		return (
			row !== undefined &&
			move !== undefined &&
			Object.entries(move.values).every(([field, value]) => valuesOf(row.record)[field] === value)
		);
	};

	const cellFor = (
		{ row, now, name }: { readonly row: AnyRow; readonly now: AnyRow; readonly name: string },
		{ from, to }: Pick<Moved, 'from' | 'to'>,
		rooms: { readonly before: Room | undefined; readonly after: Room | undefined },
		{ person, place }: { readonly person: string; readonly place: TypedCell['place'] }
	): TypedCell | undefined => {
		const moves = movesOf(row, person);
		if (!moves) return undefined;
		const { before, after } = rooms;
		const isAside = beside !== undefined && after !== undefined && after.id !== roomIn(now);
		if (isAside && moves !== 'anywhere') return undefined;
		const values = valuesOf(now.record);
		const room = isAside && after ? { [beside]: after.id === NO_ROOM ? null : after.id } : {};
		const textAt = (time: Pick<Moved, 'from' | 'to'>, room: Room | undefined) =>
			[movedText(time), ...(isAside && room ? [room.name] : [])].join(', ');
		const earlier = { from: Number(values[start]), to: Number(values[end]) };
		const move: Move = {
			values: { [start]: from, [end]: to, ...room },
			labels: isAside && after ? { [beside]: after.id === NO_ROOM ? '' : after.name } : {},
			says: `Moved to ${textAt({ from, to }, after)}`,
			undone: isAside && isCopied ? null : `Moved back to ${textAt(earlier, before)}`
		};
		const cell: TypedCell = {
			resource: resourceName,
			id: row.record.id,
			field: '',
			draft: '',
			label: '',
			name,
			row,
			place,
			told: null,
			move
		};
		return { ...cell, told: filledWith(kit, person, cell).problem() };
	};

	return { movesOf, withMoves, liftedFrom, beginsIn, refusedIn, isStoredIn, cellFor };
};
