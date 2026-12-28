import * as Effect from 'effect/Effect';
import { Command, type Component } from 'effect/ui';
import { failedToast, ToastProvider } from '#repo/components/internal';
import { labelsOf, valuesOf, type AnyRow, type Kit } from '../pages/kit.ts';
import { NO_RIGHT, NOT_ACCEPTED, refusalOn } from '../pages/refusals.ts';
import { applySaved, type SavedChange } from '../pages/saved.ts';
import {
	CellsEvents,
	CellsMessage,
	type Answer,
	type Cell,
	type Cells,
	type CellsProps,
	type Told
} from './cells.ts';
import { filledWith, inputAt, storedDraft, textIn } from './filled.ts';
import * as Queue from './queue.ts';

type Step = Component.Update<Cells, CellsMessage, CellsEvents, CellsProps>;
type KitOf = (resource: string) => Kit | undefined;

const Fade = Command.make('Fade', {}, () => Effect.sleep('2 seconds'));

const titleOf = (kit: Kit, { field, name }: Cell) => `${kit.field(field).title} of ${name}`;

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

const isStored = (kit: Kit, { row, field, draft }: Cell, now = row) =>
	storedDraft(kit, now, field) === draft;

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

const labelOf = ({ field, label }: Cell) => (label === '' ? {} : { [field]: label });

const savedAs = (
	kit: Kit,
	cell: Cell,
	{ reply, sent }: Extract<Answer, { readonly _tag: 'Saved' }>
) => {
	const reported = kit.update?.saves?.(reply as never, sent as never);
	return { ...kit.update?.sets, ...(reported ?? { [cell.field]: sent[cell.field] }) };
};

const refusedAs = (
	kit: Kit,
	person: string,
	cell: Cell,
	refusal: Extract<Answer, { readonly _tag: 'Refused' }>
): { readonly told: Told; readonly row: AnyRow } => {
	const { field, row, draft, label } = cell;
	const { action, open } = filledWith(kit, person, cell);
	const { refused, now, told } = refusalOn(
		kit,
		action,
		{
			person,
			row,
			newest: row,
			open,
			typed: { drafts: { [field]: draft }, labels: { [field]: label } }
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
			theirs: now && own ? { by, text: textIn(kit, next, field) } : null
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
		const own = answer.inputs.find(({ input }) => input === cell.field);
		return plain(own ? (own.message ?? inputAt(kit, cell.field)?.invalid ?? '') : NOT_ACCEPTED);
	}
	return plain(NO_RIGHT);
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
	if (answer._tag === 'Unanswered') {
		const { cells, again } = Queue.unanswered(model, cell, answer.attempt);
		return $.set(cells).run(send(kit, props.person, again));
	}
	if (answer._tag === 'Saved') {
		const change = changeOf(cell, at, savedAs(kit, cell, answer), labelOf(cell));
		const row = applySaved(kit.resource, cell.row, [change]) ?? cell.row;
		const said = `${titleOf(kit, cell)} saved.`;
		return settle(kitOf, $, { ...Queue.saved(model, cell, row), said })
			.run(Fade.make().pipe(Command.as(CellsMessage.Faded({ turn }))))
			.emit(CellsEvents.Saved({ change }));
	}
	const { told, row } = toldBy(kit, props.person, cell, answer);
	const isAlike = told.theirs !== null && isStored(kit, cell, row);
	const said = isAlike
		? `${titleOf(kit, cell)} saved.`
		: `${titleOf(kit, cell)} not saved. ${told.reason}`;
	const cells = isAlike
		? Queue.without(Queue.saved(model, cell, row), turn)
		: Queue.refused(model, cell, told, row);
	const next = settle(kitOf, $, { ...cells, said });
	const seen = told.theirs
		? next.emit(
				CellsEvents.Saved({
					change: changeOf(cell, at, valuesOf(row.record), labelsOf(row))
				})
			)
		: next;
	return isAlike || props.path === cell.place.path
		? seen
		: seen.send(
				ToastProvider,
				failedToast(`cell ${turn}`, `${titleOf(kit, cell)} was not saved`, told.reason)
			);
};

export const save = (kitOf: KitOf, $: Step, message: CellsMessage) =>
	CellsMessage.match(message, {
		Typed: ({ cell }) => settle(kitOf, $, Queue.typed($.model, cell)),
		Dropped: ({ turn }) => $.set(Queue.without($.model, turn)),
		Faded: ({ turn }) => $.set(Queue.without($.model, turn)),
		Wanted: ({ cell }) => $.set({ ...$.model, wanted: cell }),
		Answered: (answer) => answered(kitOf, $, answer)
	});
