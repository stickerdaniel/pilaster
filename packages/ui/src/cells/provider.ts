import { Component } from 'effect/ui';
import { warnBeforeClosing } from '../action/warn-before-closing.ts';
import type { Kit } from '../pages/kit.ts';
import {
	Cells,
	CellsEvents,
	CellsMessage,
	CellsProps,
	isUnsaved,
	NO_CELLS,
	RECEIVES,
	TypedCells
} from './cells.ts';
import { lateCells } from './late-cells.ts';

export const cellsKeptBy = (kitOf: (resource: string) => Kit | undefined) =>
	Component.define({
		name: 'TypedCells',
		props: CellsProps,
		model: Cells,
		message: CellsMessage,
		events: CellsEvents,
		shares: {
			key: TypedCells,
			value: ({ model }) => model,
			schema: Cells,
			receives: RECEIVES
		},
		restore: false
	}).make({
		init: () => NO_CELLS,
		onPropsChange: ({ undone }, previous) =>
			undone && undone !== previous.undone ? CellsMessage.Typed({ cell: undone }) : undefined,
		update: ($, message) => lateCells()?.save(kitOf, $, message) ?? $.model,
		subscriptions: ({ model }) => [model.all.some(isUnsaved) && warnBeforeClosing]
	});
