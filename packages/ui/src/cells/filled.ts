import * as Equal from 'effect/Equal';
import * as Result from 'effect/Result';
import {
	inputOf,
	isEmptyAt,
	lossTextOf,
	refusedInputs,
	unusedIn,
	type AnyAction
} from '#repo/core/internal';
import {
	accessIn,
	changedIn,
	draftsOf,
	entriesOf,
	lockedIn,
	misfitsIn,
	nestedIn,
	openIn,
	problemsIn,
	sentIn,
	typedIn
} from '../pages/entries.ts';
import { onlyWhile } from '../pages/in-use.ts';
import { labelsOf, valuesOf, type AnyRow, type Kit } from '../pages/kit.ts';
import type { Told, TypedCell } from './cells.ts';

type Draft = Pick<TypedCell, 'row' | 'field' | 'draft' | 'move'>;

const updateOf = ({ update }: Kit) => update as AnyAction;

export const inputAt = (kit: Kit, field: string) => kit.inputs(updateOf(kit))[field];

export const storedDraft = (kit: Kit, row: AnyRow, field: string) =>
	draftsOf(entriesOf(kit, updateOf(kit), row.record), row)[field] ?? '';

export const textIn = (kit: Kit, row: AnyRow, field: string) =>
	kit.field(field).text({
		value: valuesOf(row.record)[field] as never,
		label: labelsOf(row)[field]
	}) || 'empty';

const draftIn = (kit: Kit, field: string, value: unknown) =>
	value === null ? '' : (inputAt(kit, field)?.draft(value as never) ?? '');

const typedOver = (kit: Kit, { field, draft, move }: Draft) =>
	move
		? Object.fromEntries(
				Object.entries(move.values).map(([id, value]) => [id, draftIn(kit, id, value)])
			)
		: { [field]: draft };

export const isStored = (kit: Kit, { row, field, draft, move }: Draft, now = row) => {
	const values = valuesOf(now.record);
	return move
		? Object.entries(move.values).every(([id, value]) => values[id] === value)
		: storedDraft(kit, now, field) === draft;
};

export const filledWith = (kit: Kit, person: string, cell: Draft) => {
	const { row, move } = cell;
	const own = typedOver(kit, cell);
	const isOwn = (id: string) => id in own;
	const action = updateOf(kit);
	const { record } = row;
	const entries = entriesOf(kit, action, record);
	const before = draftsOf(entries, row);
	const drafts = { ...before, ...own };
	const found = accessIn(kit, entries, drafts, person, row, row, { shown: Object.keys(own) });
	const open = openIn(entries, found.now);
	const exact = Object.fromEntries(
		Object.entries(move?.values ?? {}).filter(
			([id, value]) => valuesOf(record)[id] !== value && open.some((entry) => entry.field.id === id)
		)
	);
	const changed = move ? Object.keys(exact) : changedIn(open, drafts, before);
	const sent = sentIn(entries, changed, record);
	const typed = nestedIn(entries, {
		...lockedIn(sent, found, record),
		...typedIn(openIn(sent, found.now), drafts, changed, [row]),
		...exact
	});
	const outside = (): Told | null => {
		const input = inputOf(action, { record: record as never, typed: typed as never, newId: '' });
		if (Result.isSuccess(input)) return null;
		const refused = refusedInputs(action, input.failure).find(({ input }) => isOwn(input));
		const invalid = inputAt(kit, refused?.input ?? '')?.invalid ?? '';
		return refused ? { reason: refused.message ?? invalid, elsewhere: false, theirs: null } : null;
	};
	const problem = (): Told | null => {
		const [barred] = found.barred ?? [];
		if (barred !== undefined)
			return { reason: lossTextOf(kit.resource.schema, barred), elsewhere: false, theirs: null };
		const mine = problemsIn(action, open, drafts, before).find(({ inputs }) => inputs.some(isOwn));
		const [misfit = mine] = mine ? [] : misfitsIn(kit, entries, drafts, found, record);
		if (!misfit) return outside();
		const elsewhere = misfit.inputs.some((id) => !isOwn(id));
		return { reason: misfit.message, elsewhere, theirs: null };
	};
	return { action, open, drafts, own, typed, emptied: found.emptied ?? [], problem };
};

export const unusedText = (kit: Kit, { record }: AnyRow, field: string) => {
	const { schema } = kit.resource;
	const values = valuesOf(record);
	return unusedIn(schema, values).has(field) && isEmptyAt(schema, field, values[field])
		? onlyWhile(schema, field)
		: null;
};

const detects = ({ refusals }: AnyAction) =>
	Object.values(refusals).some((refusal) => refusal?.current !== undefined);

export const baseOf = (kit: Kit, opened: AnyRow, field: string, newest: AnyRow) => {
	if (detects(updateOf(kit))) return { row: opened, meanwhile: null };
	const [before, now] = [opened, newest].map(({ record }) => valuesOf(record)[field]);
	const theirs = { by: 'Somebody', text: textIn(kit, newest, field) };
	const reason = `${theirs.by} changed it to ${theirs.text}.`;
	const meanwhile: Told = { reason, elsewhere: false, theirs };
	return { row: newest, meanwhile: Equal.equals(before, now) ? null : meanwhile };
};
