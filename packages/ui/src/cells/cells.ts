import * as Schema from 'effect/Schema';
import { Component, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { AnyRow, Before, labelsOf, type Kit } from '../pages/kit.ts';
import { RouteValue } from '../pages/routes.ts';
import { SavedChange } from '../pages/saved.ts';
import { Attempt } from '../resource/resource-queries.ts';

export const CELL = 'data-cell';
export const CHANGE = 'data-change';
export const ON_A_PHONE = '(width < 48rem), (pointer: coarse)';

export const CellBox = Html.ref('CellBox', 'td');

export const To = Schema.Literals(['below', 'above', 'next', 'before', 'stay', 'away']);
export type To = typeof To.Type;

const Spot = { id: Schema.String, field: Schema.String };
export const CellSpot = Schema.Struct(Spot);
export type CellSpot = typeof CellSpot.Type;

export const Place = Schema.Struct({
	route: RouteValue,
	path: Schema.String,
	at: Schema.String,
	index: Schema.Int
});
export type Place = typeof Place.Type;

const typed = {
	resource: Schema.String,
	...Spot,
	name: Schema.String,
	draft: Schema.String,
	label: Schema.String,
	row: AnyRow,
	place: Place
};

export const Told = Schema.Struct({
	reason: Schema.String,
	elsewhere: Schema.Boolean,
	theirs: Schema.NullOr(Schema.Struct({ by: Schema.String, text: Schema.String }))
});
export type Told = typeof Told.Type;

export interface Move {
	readonly values: Readonly<Record<string, unknown>>;
	readonly labels: Readonly<Record<string, string>>;
	readonly says: string;
	readonly undone: string | null;
}
const Move = AnyRow as unknown as Schema.Codec<Move, unknown>;

export const TypedCell = Schema.Struct({
	...typed,
	told: Schema.NullOr(Told),
	move: Schema.optionalKey(Move)
});
export type TypedCell = typeof TypedCell.Type;

export const Cell = Schema.Struct({
	...TypedCell.fields,
	turn: Schema.Int,
	stands: Schema.Literals(['waiting', 'sending', 'saved', 'refused', 'taken']),
	late: Schema.Boolean,
	attempt: Schema.NullOr(Attempt),
	before: Schema.NullOr(AnyRow)
});
export type Cell = typeof Cell.Type;

const Lifted = {
	resource: Schema.String,
	id: Schema.String,
	row: AnyRow
};

export const Cells = Schema.Struct({
	all: Schema.Array(Cell),
	turns: Schema.Int,
	said: Schema.String,
	wanted: Schema.NullOr(Cell),
	back: Schema.NullOr(Cell),
	lifted: Schema.NullOr(Schema.Struct(Lifted))
});
export type Cells = typeof Cells.Type;

export const CellsProps = Schema.Struct({
	person: Schema.String,
	path: Schema.String,
	undone: Schema.Int
});
export type CellsProps = typeof CellsProps.Type;

export const MOVED = -1;
export const MOVING = -2;
export const REMOVED = -3;
export const SAVED = -4;

export const NO_CELLS: Cells = {
	all: [],
	turns: 0,
	said: '',
	wanted: null,
	back: null,
	lifted: null
};

export type Answer = Kit['queries']['Answer']['Type'];
const Answer = Schema.Unknown as unknown as Schema.Codec<Answer, unknown>;

export const CellsMessage = UiSchema.TaggedEnum({
	Lifted,
	Typed: { cell: TypedCell },
	Dropped: { turn: Schema.Int },
	Resent: { turn: Schema.Int },
	Undone: {},
	Wanted: { cell: Schema.NullOr(Cell) },
	Answered: { turn: Schema.Int, answer: Answer, at: Schema.Number },
	Faded: { turn: Schema.Int }
});
export type CellsMessage = typeof CellsMessage.Type;
export type CellsAsked = Extract<CellsMessage, { readonly _tag: (typeof RECEIVES)[number] }>;

export const CellsEvents = UiSchema.TaggedEnum({
	Saved: { change: SavedChange, undoable: Schema.Boolean, before: Schema.optional(Before) },
	Moving: { is: Schema.Boolean }
});
export type CellsEvents = typeof CellsEvents.Type;

export const RECEIVES = ['Lifted', 'Typed', 'Dropped', 'Resent', 'Wanted'] as const;

export const TypedCells = Component.sharedKey({
	name: 'TypedCells',
	schema: Cells,
	message: CellsMessage,
	receives: RECEIVES
});

export const isOpen = ({ stands }: Cell) => stands === 'waiting' || stands === 'sending';
export const openMove = ({ all }: Cells) => all.findLast((cell) => cell.move && isOpen(cell));
export const movedBy = (row: AnyRow, { values, labels }: Move): AnyRow => ({
	...row,
	record: { ...row.record, ...values },
	labels: { ...labelsOf(row), ...labels } as AnyRow['labels']
});

export const isRefused = ({ stands }: Cell) => stands === 'refused' || stands === 'taken';
export const isLost = (cell: Cell) => isRefused(cell) && !cell.move;
export const isUnsaved = (cell: Cell) => cell.stands !== 'saved' && !(cell.move && isRefused(cell));

export const keyOf = ({ id, field }: CellSpot) => `${id} ${field}`;

export const cellAt = (cells: readonly Cell[], spot: CellSpot) =>
	cells.findLast((cell) => keyOf(cell) === keyOf(spot));
