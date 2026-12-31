import * as Effect from 'effect/Effect';
import * as Equal from 'effect/Equal';
import * as Struct from 'effect/Struct';
import { Command, type Component } from 'effect/ui';
import {
	failedToast,
	lastingToast,
	successToast,
	ToastProvider,
	undoToast
} from '#repo/components/internal';
import { ownerOf, useIn } from '#repo/core/internal';
import { areEmpty, namedIn } from '../pages/in-use.ts';
import { labelsOf, valuesOf, type AnyRow, type Kit } from '../pages/kit.ts';
import { NO_RIGHT, NOT_ACCEPTED, refusalOn } from '../pages/refusals.ts';
import { applySaved, goesOn, revisionIn, sentFrom, type SavedChange } from '../pages/saved.ts';
import {
	CellsEvents,
	CellsMessage,
	MOVED,
	openMove,
	type Answer,
	type Cell,
	type Cells,
	type CellsProps,
	type Told
} from './cells.ts';
import { filledWith, inputAt, isStored, textIn } from './filled.ts';
import * as Queue from './queue.ts';

type Step = Component.Update<Cells, CellsMessage, CellsEvents, CellsProps>;
type KitOf = (resource: string) => Kit | undefined;

const Fade = Command.make('Fade', {}, () => Effect.sleep('2 seconds'));

const titleOf = (kit: Kit, { field, name, move }: Cell) =>
	move ? name : `${kit.field(field).title} of ${name}`;

const send = (kit: Kit, person: string, cell: Cell) => {
	const { action, typed, emptied } = filledWith(kit, person, cell);
	return kit.queries.RunAction.make({
		action: action.actionName,
		record: sentFrom(kit.resource, cell.row, [...Queue.changedBy(cell), ...emptied]),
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
		const isBehind = next.all.some(
			(each) => each.stands === 'sending' && Queue.isInRecord(each, cell)
		);
		return cell.stands !== 'waiting' || isBehind || !kit || !isStored(kit, cell);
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

const tellsAfter = (
	{ resource }: Kit,
	sent: Cell,
	{ record }: AnyRow,
	emptied: readonly string[] = []
) => {
	const own = [...Queue.changedBy(sent), ...emptied, revisionIn(resource, record)];
	const held = valuesOf(record);
	return ([id, value]: readonly [string, unknown]) =>
		own.includes(id) || !(id in resource.schema.fields) || Equal.equals(held[id], value);
};

const savedOver =
	(kit: Kit, sent: Cell, change: SavedChange, emptied: readonly string[]) => (before: AnyRow) => {
		const told = Object.entries(change.record ?? {}).filter(tellsAfter(kit, sent, before, emptied));
		const record = Object.fromEntries(told);
		return applySaved(kit.resource, before, [{ ...change, record }]) ?? before;
	};

const emptiedBy = ({ resource: { schema } }: Kit, sent: Cell, changed: readonly string[]) => {
	const { when } = useIn(schema);
	const own = Queue.changedBy(sent);
	const owners = new Set(changed.map((path) => ownerOf(schema.fields, path)));
	return [...owners].filter((id) => id in when && !own.includes(id));
};

interface Refusal {
	readonly told: Told;
	readonly row: AnyRow;
	readonly current?: object | null | undefined;
}

const refusedAs = (
	kit: Kit,
	person: string,
	cell: Cell,
	refusal: Extract<Answer, { readonly _tag: 'Refused' }>
): Refusal => {
	const { field, row, move } = cell;
	const { action, open, own: drafts } = filledWith(kit, person, cell);
	const { current, after, told } = refusalOn(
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
	const next = after ? { ...after, labels } : row;
	return {
		row: next,
		current,
		told: {
			reason: told
				.map(({ inputs: [id = ''], by, message }) =>
					by === undefined || id === '' || id in drafts
						? message
						: namedIn(message, by, kit.field(id).title)
				)
				.join(' '),
			elsewhere: told.some(({ inputs }) => inputs.some((id) => id !== field)),
			theirs:
				after && own && !move ? { by: own.by ?? 'Somebody', text: textIn(kit, next, field) } : null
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
	{ told, row, current, at }: Refusal & { readonly at: number }
) => {
	const { model, props } = $;
	const kit = kitOf(cell.resource);
	if (!kit) return $.set(model);
	const { turn, move } = cell;
	const title = titleOf(kit, cell);
	const isAlike = told.theirs !== null && isStored(kit, cell, row);
	const said = move ? '' : isAlike ? `${title} saved.` : `${title} not saved. ${told.reason}`;
	const cells = isAlike
		? Queue.without(
				Queue.saved(model, cell, row, (before) =>
					Object.entries(row.record).every(tellsAfter(kit, cell, before)) ? row : before
				),
				turn
			)
		: Queue.refused(model, cell, told, row);
	const next = settle(kitOf, $, { ...cells, said });
	const isNews = told.theirs !== null || (move !== undefined && row !== cell.row);
	const change = changeOf(cell, at, valuesOf(current ?? {}), labelsOf(row));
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

const undoOf = (
	cell: Cell,
	row: AnyRow,
	changed: readonly string[],
	emptied: readonly string[] = []
): Cell | null => {
	const { move, before } = cell;
	if (!move || move.undone === null) return null;
	const moved = Object.keys(move.values).filter((id) => changed.includes(id));
	if (moved.length === 0) return null;
	const ids = [...moved, ...emptied];
	const seen = before ?? cell.row;
	const labels = Object.keys(move.labels)
		.filter((id) => ids.includes(id))
		.map((id) => [id, labelsOf(seen)[id] ?? '']);
	return {
		...cell,
		row,
		move: {
			values: Struct.pick(valuesOf(seen.record), ids),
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
	const isAwaited = model.all.some(
		(each) => each.move && each.stands === 'waiting' && Queue.isInRecord(each, cell)
	);
	if (answer._tag === 'Unanswered' && cell.move && !isAwaited)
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
		const changed = kit.update?.changed?.(answer.reply as never);
		const emptied = emptiedBy(kit, cell, changed ?? []);
		const after = savedOver(kit, cell, change, emptied);
		const tells = (says: string) =>
			emptied.length === 0
				? says
				: `${says}. ${areEmpty(emptied.map((id) => kit.field(id).title))}`;
		const says = tells(`${titleOf(kit, cell)} saved`);
		const said = move ? '' : emptied.length === 0 ? `${says}.` : says;
		const isLast = move !== undefined && turn > (model.back?.turn ?? 0);
		const own = changed ?? Object.keys(move?.values ?? {});
		const lasting = kit.lastingIn(own);
		const undone = lasting === '' ? undoOf(cell, after(cell.row), own, emptied) : null;
		const back = isLast ? undone : model.back;
		const next = { ...Queue.saved(model, cell, row, after), said, back };
		const step = settle(kitOf, $, next)
			.run(Fade.make().pipe(Command.as(CellsMessage.Faded({ turn }))))
			.emit(
				CellsEvents.Saved({
					change,
					undoable: isLast && back !== null,
					...(!move && changed?.length && { before: { row: cell.row, changed, says } })
				})
			);
		if (!isLast) return step;
		if (lasting !== '')
			return step.send(ToastProvider, lastingToast(String(MOVED), tells(move.says), lasting));
		return back
			? step.send(ToastProvider, undoToast(String(MOVED), tells(move.says)))
			: step.send(ToastProvider, successToast(String(MOVED), tells(move.says)));
	}
	const refusal = toldBy(kit, props.person, cell, answer);
	const emptied = [cell.row, refusal.row].flatMap(
		(row) => filledWith(kit, props.person, { ...cell, row }).emptied
	);
	const asked = [...Queue.askedIn(model, cell), ...emptied];
	if (goesOn(kit.resource, cell.row, refusal.row, asked))
		return settle(kitOf, $, Queue.again(model, cell, refusal.row));
	return refuse(kitOf, $, { ...cell, late: false }, { ...refusal, at });
};

const stepped = (kitOf: KitOf, $: Step, message: CellsMessage) =>
	CellsMessage.match(message, {
		Lifted: (lifted) => $.set(Queue.lifted($.model, lifted)),
		Typed: ({ cell }) => settle(kitOf, $, Queue.typed($.model, cell)),
		Undone: () => {
			const last = openMove($.model);
			const { back: saved } = $.model;
			const isOpen = last && last.turn > (saved?.turn ?? 0);
			const back = isOpen ? undoOf(last, last.row, Object.keys(last.move?.values ?? {})) : saved;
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

export const save = (kitOf: KitOf, $: Step, message: CellsMessage) => {
	const next = stepped(kitOf, $, message);
	const is = openMove(next.model) !== undefined;
	return is === (openMove($.model) !== undefined) ? next : next.emit(CellsEvents.Moving({ is }));
};
