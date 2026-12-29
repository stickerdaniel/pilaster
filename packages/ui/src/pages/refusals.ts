import {
	currentAfter,
	namesIn,
	problemsOf,
	refusalText,
	type AnyAction
} from '#repo/core/internal';
import { placeOf, type Entry } from './entries.ts';
import { labelsOf, valuesOf, type AnyRow, type Kit, type Labels } from './kit.ts';
import { applySaved } from './saved.ts';

export const NO_RIGHT = 'You do not have the right to do this.';
export const NOT_ACCEPTED = 'The server does not accept what this form sends.';

export const takenBy = (
	action: AnyAction,
	rejection: unknown,
	sent: Readonly<Record<string, unknown>>
) => {
	const refused = rejection as {
		readonly _tag: string;
		readonly field: string;
		readonly id: string;
	};
	const { _tag, field, id } = refused;
	if (_tag === 'RecordTaken') return { field, id, message: refusalText(action, refused).text };
	return _tag === 'RecordExists' && typeof sent['id'] === 'string'
		? { field: 'id', id: sent['id'], message: 'This ID is taken.' }
		: undefined;
};

export const refusalOn = (
	kit: Kit,
	action: AnyAction,
	{
		person,
		row,
		newest,
		open,
		typed
	}: {
		readonly person: string;
		readonly row: AnyRow | null;
		readonly newest: AnyRow | null;
		readonly open: readonly Entry[];
		readonly typed: { readonly drafts: Labels; readonly labels: Labels };
	},
	{ rejection, labels }: { readonly rejection: unknown; readonly labels: Labels }
) => {
	const refused = rejection as { readonly _tag: string };
	const current = currentAfter(action, refused);
	const now = current ? { ...newest?.record, ...current } : null;
	const veil = kit.veilOf(
		person,
		[row, newest, newest && now && { ...newest, record: now }].flatMap((state) => state ?? []),
		refused
	);
	const linesAt = (path: string) =>
		open.find(({ field }) => field.id === path.split('.')[0])?.lines;
	const label = (field: string, id: string) =>
		veil.label(
			field,
			namesIn(typed.labels[field] ?? '').get(id) ??
				namesIn(row ? labelsOf(row)[field] : undefined).get(id) ??
				linesAt(field)?.nameAt(field, id, typed.labels, newest ? labelsOf(newest) : {}) ??
				labels[field] ??
				(String(valuesOf(newest?.record ?? {})[field]) === id && newest
					? labelsOf(newest)[field]
					: undefined) ??
				((typed.drafts[field] === id && typed.labels[field]) || id)
		);
	const shown = (field: string, value: unknown) =>
		kit.field(field).text({ value: value as never, label: label(field, String(value)) });
	const told = problemsOf(action, veil.over(refused), { label, shown }).map(({ at, text }) => {
		const place = placeOf(open, at);
		return {
			...place,
			isLocked: at.length > 0 && place.inputs.length === 0,
			message: veil.told(
				text,
				`This ${kit.noun.one} has changed, and some of its details are hidden from you.`
			)
		};
	});
	const change = { resource: kit.resource.resourceName, id: newest?.record.id ?? '', at: 0 };
	const after =
		newest && now && current
			? {
					...newest,
					seenAt: applySaved(kit.resource, newest, [
						{ ...change, record: valuesOf(current), labels: {} }
					])?.seenAt,
					record: now as AnyRow['record'],
					locked: undefined
				}
			: null;
	return { refused, current, now, after, told, shown };
};
