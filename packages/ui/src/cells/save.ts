import * as Effect from 'effect/Effect';
import * as Struct from 'effect/Struct';
import { Command, type Component } from 'effect/ui';
import { failedToast, successToast, ToastProvider, undoToast } from '#repo/components/internal';
import { labelsOf, valuesOf, type AnyRow, type Kit } from '../pages/kit.ts';
import { NO_RIGHT, NOT_ACCEPTED, refusalOn } from '../pages/refusals.ts';
import { applySaved, type SavedChange } from '../pages/saved.ts';
import {
	CellsEvents,
	CellsMessage,
	MOVED,
	type Answer,
	type Cell,
	type Cells,
	type CellsProps,
	type Told,
	type TypedCell
} from './cells.ts';
import { filledWith, inputAt, isStored, textIn } from './filled.ts';
import * as Queue from './queue.ts';

type Step = Component.Update<Cells, CellsMessage, CellsEvents, CellsProps>;
type KitOf = (resource: string) => Kit | undefined;

const Fade = Command.make('Fade', {}, () => Effect.sleep('2 seconds'));

const titleOf = (kit: Kit, { field, name, move }: Cell) =>
	move ? name : `${kit.field(field).title} of ${name}`;

const send = (kit: Kit, person: string, cell: Cell) => {
	const { action, typed } = filledWith(kit, person, cell);
	return kit.queries.RunAction.make({
		action: action.actionName,
		record: cell.row.record,
		typed,
		attempt: cell.attempt,
		form: `cell ${cell.turn}`
	}).pipe(
		Command.map((answer) =>
			CellsMessage.Answered({ turn: cell.turn, answer: answer as Answer, at: Date.now() })
		)
	);
};

const settle = (kitOf: KitOf, $: Step, next: Cells) => {
	const all = next.all.filter((cell) => {
		const kit = kitOf(cell.resource);
		return cell.stands !== 'waiting' || !kit || !isStored(kit, cell);
	});
	const { cells, sent } = Queue.sendNext({ ...next, all });
	return $.set(cells).run(
		...sent.flatMap((cell) => {
			const kit = kitOf(cell.resource);
			return kit ? [send(kit, $.props.person, cell)] : [];
		})
	);
};

const changeOf = (
	{ resource, id }: Cell,
	at: number,
	record: Readonly<Record<string, unknown>>,
	labels: SavedChange['labels']
): SavedChange => ({ resource, id, at, record, labels });

const labelOf = ({ field, label, move }: Cell) =>
	move ? move.labels : label === '' ? {} : { [field]: label };

const savedAs = (
	kit: Kit,
	cell: Cell,
	{ reply, sent }: Extract<Answer, { readonly _tag: 'Saved' }>
) => {
	const reported = kit.update?.saves?.(reply as never, sent as never);
	const asked = cell.move ? Object.keys(cell.move.values) : [cell.field];
	return { ...kit.update?.sets, ...(reported ?? Struct.pick(sent, asked)) };
};

const toldIn =
	({ update }: Kit, before: AnyRow, after: AnyRow, told: object) =>
	(field: string) => {
		const [seen, now] = [before, after].map(({ record }) => valuesOf(record));
		const isNext = Object.values(update?.given ?? {}).every((id) => {
			if (typeof id !== 'string') return true;
			const [from, to] = [seen?.[id], now?.[id]];
			return typeof from !== 'number' || typeof to !== 'number' || to - from <= 1;
		});
		return isNext || field in told;
	};

const refusedAs = (
	kit: Kit,
	person: string,
	cell: Cell,
	refusal: Extract<Answer, { readonly _tag: 'Refused' }>
): { readonly told: Told; readonly row: AnyRow } => {
	const { field, row, move } = cell;
	const { action, open, own: drafts } = filledWith(kit, person, cell);
	const { refused, now, told } = refusalOn(
		kit,
		action,
		{
			person,
			row,
			newest: row,
			open,
			typed: { drafts, labels: labelOf(cell) }
		},
		refusal
	);
	const own = told.find(({ inputs }) => inputs.includes(field));
	const labels = { ...labelsOf(row), ...refusal.labels } as AnyRow['labels'];
	const next = now ? { ...row, record: now as AnyRow['record'], labels, locked: undefined } : row;
	const by =
		(
			refused as {
				readonly changes?: ReadonlyArray<{ readonly field: string; readonly by: string }>;
			}
		).changes?.find((change) => change.field === field)?.by ?? 'Somebody';
	return {
		row: next,
		told: {
			reason: told.map(({ message }) => message).join(' '),
			elsewhere: told.some(({ inputs }) => inputs.some((id) => id !== field)),
			theirs: now && own && !move ? { by, text: textIn(kit, next, field) } : null
		}
	};
};

const toldBy = (kit: Kit, person: string, cell: Cell, answer: Answer) => {
	const plain = (reason: string) => ({
		row: cell.row,
		told: { reason, elsewhere: false, theirs: null }
	});
	if (answer._tag === 'Refused') return refusedAs(kit, person, cell, answer);
	if (answer._tag === 'Invalid') {
		const { own } = filledWith(kit, person, cell);
		const refused = answer.inputs.find(({ input }) => input in own);
		const invalid = refused && inputAt(kit, refused.input)?.invalid;
		return plain(refused ? (refused.message ?? invalid ?? '') : NOT_ACCEPTED);
	}
	return plain(NO_RIGHT);
};

const refuse = (
	kitOf: KitOf,
	$: Step,
	cell: Cell,
	{ told, row, at }: { readonly told: Told; readonly row: AnyRow; readonly at: number }
) => {
	const { model, props } = $;
	const kit = kitOf(cell.resource);
	if (!kit) return $.set(model);
	const { turn, move } = cell;
	const title = titleOf(kit, cell);
	const isAlike = told.theirs !== null && isStored(kit, cell, row);
	const said = move ? '' : isAlike ? `${title} saved.` : `${title} not saved. ${told.reason}`;
	const cells = isAlike
		? Queue.without(Queue.saved(model, cell, row), turn)
		: Queue.refused(model, cell, told, row);
	const next = settle(kitOf, $, { ...cells, said });
	const isNews = told.theirs !== null || (move !== undefined && row !== cell.row);
	const change = changeOf(cell, at, valuesOf(row.record), labelsOf(row));
	const seen = isNews ? next.emit(CellsEvents.Saved({ change, undoable: false })) : next;
	return isAlike || props.path === cell.place.path
		? seen
		: seen.send(
				ToastProvider,
				failedToast(`cell ${turn}`, `${title} was not ${move ? 'moved' : 'saved'}`, told.reason)
			);
};

const NO_ANSWER = {
	told: {
		reason: 'No answer from the server. It may or may not be saved.',
		elsewhere: false,
		theirs: null
	}
};

const undoOf = (cell: Cell, row: AnyRow): TypedCell | undefined => {
	const { move } = cell;
	if (!move || move.undone === null) return undefined;
	const ids = Object.keys(move.values);
	const before = { values: valuesOf(cell.row.record), labels: labelsOf(cell.row) };
	const labels = Object.keys(move.labels).map((id) => [id, before.labels[id] ?? '']);
	return {
		...Struct.omit(cell, ['turn', 'stands', 'late', 'attempt']),
		row,
		told: null,
		move: {
			values: Struct.pick(before.values, ids),
			labels: Object.fromEntries(labels),
			says: move.undone,
			undone: null
		}
	};
};

const answered = (
	kitOf: KitOf,
	$: Step,
	{ turn, answer, at }: { readonly turn: number; readonly answer: Answer; readonly at: number }
) => {
	const { model, props } = $;
	const cell = model.all.find((each) => each.turn === turn);
	const kit = cell && kitOf(cell.resource);
	if (!cell || !kit) return $.set(model);
	if (answer._tag === 'Unanswered' && cell.move)
		return refuse(
			kitOf,
			$,
			{ ...cell, attempt: answer.attempt, late: true },
			{ ...NO_ANSWER, row: cell.row, at }
		);
	if (answer._tag === 'Unanswered') {
		const { cells, again } = Queue.unanswered(model, cell, answer.attempt);
		return $.set(cells).run(send(kit, props.person, again));
	}
	if (answer._tag === 'Saved') {
		const change = changeOf(cell, at, savedAs(kit, cell, answer), labelOf(cell));
		const row = applySaved(kit.resource, cell.row, [change]) ?? cell.row;
		const { move } = cell;
		const isTold = toldIn(kit, cell.row, row, change.record ?? {});
		const said = move ? '' : `${titleOf(kit, cell)} saved.`;
		const back = undoOf(cell, row) ?? null;
		const next = { ...Queue.saved(model, cell, row, isTold), said, ...(move && { back }) };
		const step = settle(kitOf, $, next)
			.run(Fade.make().pipe(Command.as(CellsMessage.Faded({ turn }))))
			.emit(CellsEvents.Saved({ change, undoable: back !== null }));
		if (!move) return step;
		return back
			? step.send(ToastProvider, undoToast(String(MOVED), move.says))
			: step.send(ToastProvider, successToast(String(MOVED), move.says));
	}
	return refuse(
		kitOf,
		$,
		{ ...cell, late: false },
		{ ...toldBy(kit, props.person, cell, answer), at }
	);
};

export const save = (kitOf: KitOf, $: Step, message: CellsMessage) =>
	CellsMessage.match(message, {
		Lifted: (lifted) => $.set(Queue.lifted($.model, lifted)),
		Typed: ({ cell }) => settle(kitOf, $, Queue.typed($.model, cell)),
		Undone: () => {
			const { back } = $.model;
			if (!back) return $.set($.model);
			return settle(kitOf, $, Queue.typed({ ...$.model, back: null }, back)).send(ToastProvider, {
				_tag: 'RequestedClose',
				id: String(MOVED)
			});
		},
		Dropped: ({ turn }) => $.set(Queue.without($.model, turn)),
		Resent: ({ turn }) => settle(kitOf, $, Queue.resent($.model, turn)),
		Faded: ({ turn }) => $.set(Queue.without($.model, turn)),
		Wanted: ({ cell }) => $.set({ ...$.model, wanted: cell }),
		Answered: (answer) => answered(kitOf, $, answer)
	});
