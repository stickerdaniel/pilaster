import * as AsyncResult from 'effect/reactivity/AsyncResult';
import { Command, Component } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import { successToast } from '#repo/components/internal';
import { refusalText, type AnyAction } from '#repo/core/internal';
import { changesAfter } from '../action/changes.ts';
import { MOVE } from '../resource/in-line.ts';
import { RefreshRows } from '../resource/panel-queries.ts';
import {
	inOrder,
	isAway,
	orderedRows,
	type Move,
	type OrderDrawing
} from '../table/ordered-rows.ts';
import { popupFallback } from './fallbacks.ts';
import { withoutRefusal } from './late-order.ts';
import type { AnyRow, Kit } from './kit.ts';
import { NO_RIGHT, NOT_ACCEPTED } from './refusals.ts';

export interface Sent extends Move {
	readonly savedAt: number | null;
	readonly says: string;
}

export interface MoveTo {
	readonly open: boolean;
	readonly id: string;
	readonly name: string;
	readonly number: number;
}

export interface Ordering {
	readonly moves: readonly Sent[];
	readonly moveTo: MoveTo | null;
	readonly refused: string;
}

export type Step =
	| { readonly _tag: 'Came' }
	| { readonly _tag: 'Moved'; readonly move: Move; readonly says: string }
	| { readonly _tag: 'Saved'; readonly at: number }
	| { readonly _tag: 'Refused'; readonly text: string }
	| { readonly _tag: 'Settled'; readonly at: number }
	| { readonly _tag: 'Looked' }
	| { readonly _tag: 'Asked'; readonly row: AnyRow; readonly number: number }
	| { readonly _tag: 'Closed' }
	| { readonly _tag: 'Left' };

const NONE: Ordering = { moves: [], moveTo: null, refused: '' };
const MOVE_TO = 'move to';
const UNANSWERED = 'No answer from the server. The list shows what it has.';

export const listOrderOf = (kit: Kit) => {
	const MoveToDialog = Component.lazy('MoveTo', () =>
		import('./move-to.ts').then(({ moveToOf }) => moveToOf(kit))
	);

	const refresh = RefreshRows.make({ resource: kit.resource.resourceName }).pipe(Command.asNoop);

	const send = <Msg>(move: AnyAction, { id, after, before }: Move, on: (step: Step) => Msg) =>
		kit.queries.RunAction.make({
			action: move.actionName,
			record: { id } as never,
			typed: { after, before },
			attempt: null,
			form: MOVE
		}).pipe(
			Command.map((answer) => {
				const refused = (text: string) => on({ _tag: 'Refused', text });
				if (answer._tag === 'Saved') return on({ _tag: 'Saved', at: answer.at });
				if (answer._tag === 'Denied') return refused(NO_RIGHT);
				if (answer._tag === 'Invalid') return refused(NOT_ACCEPTED);
				if (answer._tag === 'Unanswered') return refused(UNANSWERED);
				return refused(refusalText(move, answer.rejection as never).text);
			})
		);

	const update = <Msg>(
		held: Ordering | null,
		step: Step,
		{
			move,
			person,
			on
		}: {
			readonly move: AnyAction | undefined;
			readonly person: string;
			readonly on: (step: Step) => Msg;
		}
	) => {
		const order = held ?? NONE;
		if (step._tag === 'Came') return { order };
		if (step._tag === 'Looked') return { order: withoutRefusal(held) };
		const closed = order.moveTo && { ...order.moveTo, open: false };
		if (step._tag === 'Moved') {
			if (!move) return { order };
			const moves = [...order.moves, { ...step.move, savedAt: null, says: step.says }];
			return {
				order: { moves, moveTo: closed, refused: '' },
				command: send(move, step.move, on)
			};
		}
		if (step._tag === 'Saved') {
			const at = order.moves.findIndex(({ savedAt }) => savedAt === null);
			const saved = order.moves[at];
			if (!saved) return { order };
			return {
				order: { ...order, moves: order.moves.with(at, { ...saved, savedAt: step.at }) },
				toast: saved.says === '' ? undefined : successToast(`moved ${saved.id}`, saved.says)
			};
		}
		if (step._tag === 'Refused')
			return { order: { ...order, moves: [], refused: step.text }, command: refresh };
		if (step._tag === 'Settled') {
			const moves = order.moves.filter(({ savedAt }) => savedAt === null || savedAt > step.at);
			return { order: { ...order, moves } };
		}
		if (step._tag === 'Asked') {
			const { row, number } = step;
			const moveTo = { open: true, id: row.record.id, name: kit.titleOf(row, person), number };
			return { order: { ...order, moveTo } };
		}
		if (step._tag === 'Closed') return { order: { ...order, moveTo: closed } };
		return { order: { ...order, moveTo: null }, left: true };
	};

	const settledAt = (
		{ moves: [sent] }: Ordering,
		page: AsyncResult.AsyncResult<unknown, unknown>
	) =>
		sent?.savedAt != null &&
		AsyncResult.isSuccess(page) &&
		!page.waiting &&
		changesAfter([{ id: '', at: sent.savedAt }], page).length === 0
			? sent.savedAt
			: undefined;

	const view = <Msg, Row extends AnyRow & { readonly id: string }>(
		h: Html.H<Msg>,
		{ moves, moveTo }: Ordering,
		{
			rows,
			move,
			person,
			first,
			total,
			listing,
			on
		}: {
			readonly rows: readonly Row[];
			readonly move: AnyAction | undefined;
			readonly person: string;
			readonly first: number;
			readonly total: number;
			readonly listing: object;
			readonly on: (step: Step) => Msg;
		}
	) => {
		const placed = move ? inOrder(rows, moves) : rows;
		return {
			rows: placed,
			choices: move && total > 1 ? [{ value: MOVE_TO, label: move.title, danger: false }] : [],
			asked: (value: string, row: AnyRow, index: number) =>
				value === MOVE_TO ? on({ _tag: 'Asked', row, number: first + index }) : undefined,
			draw:
				move &&
				(<R>(drawing: OrderDrawing<Msg, R, Row>) =>
					orderedRows(
						h,
						{
							rows: placed,
							first,
							total,
							nameOf: (row) => kit.titleOf(row, person),
							onMoved: (move) => on({ _tag: 'Moved', move, says: '' })
						},
						drawing
					)),
			dialog:
				moveTo &&
				MoveToDialog(h, {
					key: 'move to',
					props: { ...moveTo, total, listing },
					onEmit: {
						Chosen: ({ number, after, before }) =>
							on({
								_tag: 'Moved',
								move: {
									id: moveTo.id,
									name: moveTo.name,
									after,
									before,
									leaves: isAway(placed, { after, before })
								},
								says: `${moveTo.name} is now number ${number.toLocaleString('en')}`
							}),
						Closed: () => on({ _tag: 'Closed' }),
						Settled: () => on({ _tag: 'Left' })
					},
					fallback: ({ _tag }) => popupFallback(h, 'The form', _tag === 'Failure')
				})
		};
	};

	return { update, settledAt, view };
};
