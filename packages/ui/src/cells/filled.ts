import * as Equal from 'effect/Equal';
import * as Result from 'effect/Result';
import { inputOf, refusedInputs, type AnyAction } from '#repo/core/internal';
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
import { labelsOf, valuesOf, type AnyRow, type Kit } from '../pages/kit.ts';
import type { Told, TypedCell } from './cells.ts';

type Draft = Pick<TypedCell, 'row' | 'field' | 'draft'>;

const updateOf = ({ update }: Kit) => update as AnyAction;

export const inputAt = (kit: Kit, field: string) => kit.inputs(updateOf(kit))[field];

export const storedDraft = (kit: Kit, row: AnyRow, field: string) =>
	draftsOf(entriesOf(kit, updateOf(kit), row.record), row)[field] ?? '';

export const textIn = (kit: Kit, row: AnyRow, field: string) =>
	kit.field(field).text({
		value: valuesOf(row.record)[field] as never,
		label: labelsOf(row)[field]
	}) || 'empty';

export const filledWith = (kit: Kit, person: string, { row, field, draft }: Draft) => {
	const action = updateOf(kit);
	const { record } = row;
	const entries = entriesOf(kit, action, record);
	const before = draftsOf(entries, row);
	const drafts = { ...before, [field]: draft };
	const found = accessIn(kit, entries, drafts, person, row, row);
	const open = openIn(entries, found.now);
	const changed = changedIn(open, drafts, before);
	const sent = sentIn(entries, changed, record);
	const typed = nestedIn(entries, {
		...lockedIn(sent, found, record),
		...typedIn(openIn(sent, found.now), drafts, changed, [row])
	});
	const outside = (): Told | null => {
		const input = inputOf(action, { record: record as never, typed: typed as never, newId: '' });
		if (Result.isSuccess(input)) return null;
		const own = refusedInputs(action, input.failure).find(({ input }) => input === field);
		const invalid = inputAt(kit, field)?.invalid ?? '';
		return own ? { reason: own.message ?? invalid, elsewhere: false, theirs: null } : null;
	};
	const problem = (): Told | null => {
		const own = problemsIn(action, open, drafts, before).find(({ inputs }) =>
			inputs.includes(field)
		);
		const [misfit = own] = own ? [] : misfitsIn(kit, entries, drafts, found, record);
		if (!misfit) return outside();
		const elsewhere = misfit.inputs.some((id) => id !== field);
		return { reason: misfit.message, elsewhere, theirs: null };
	};
	return { action, open, drafts, typed, problem };
};

const detects = ({ refusals }: AnyAction) =>
	Object.values(refusals).some((refusal) => refusal?.current !== undefined);

export const baseOf = (kit: Kit, opened: AnyRow, field: string, newest: AnyRow) => {
	if (detects(updateOf(kit))) return { row: opened, meanwhile: null };
	const [before, now] = [opened, newest].map(({ record }) => valuesOf(record)[field]);
	const theirs = { by: 'Somebody', text: textIn(kit, newest, field) };
	const meanwhile: Told = { reason: '', elsewhere: false, theirs };
	return { row: newest, meanwhile: Equal.equals(before, now) ? null : meanwhile };
};
