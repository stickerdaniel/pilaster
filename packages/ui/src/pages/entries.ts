import {
	acceptsNull,
	foreseenIn,
	strictest,
	withArticle,
	type AnyAction,
	type Input
} from '#repo/core';
import { chooseOne, type AnyBoundField } from '#repo/fields';
import type { Kit, Values } from './kit.ts';

export type Drafts = Readonly<Record<string, string>>;

export interface Problem {
	readonly inputs: readonly string[];
	readonly message: string;
}

export interface Entry {
	readonly field: AnyBoundField;
	readonly asked: boolean;
	readonly mayBeLeftOut: boolean;
}

export const entriesOf = (kit: Kit, action: AnyAction): readonly Entry[] => {
	const inputs = kit.inputs(action);
	const shown = action.shows.filter((id) => !(id in inputs));
	return [
		...shown.map((id) => ({ field: kit.field(id), asked: false, mayBeLeftOut: true })),
		...Object.values(inputs).map((field) => ({
			field,
			asked: true,
			mayBeLeftOut: (field as unknown as Input).mayBeLeftOut
		}))
	];
};

export const draftsOf = (entries: readonly Entry[], record: object | null): Drafts => {
	const values = new Map<string, unknown>(Object.entries(record ?? {}));
	return Object.fromEntries(
		entries.map(({ field }) => [
			field.id,
			record === null ? field.empty : field.draft(values.get(field.id) as never)
		])
	);
};

const parsed = ({ field }: Entry, drafts: Drafts) => field.parse(drafts[field.id] ?? '');

const valuesIn = (entries: readonly Entry[], drafts: Drafts, record: object | null): Values => ({
	...record,
	...Object.fromEntries(entries.map((entry) => [entry.field.id, parsed(entry, drafts)]))
});

const accessTo = (kit: Kit, entries: readonly Entry[], person: string, states: readonly Values[]) =>
	new Map(
		entries.map(({ field: { id }, asked }) => {
			const access = strictest(states.map((values) => kit.accessOf(id, person, values)));
			return [id, access === 'open' && !asked ? 'readOnly' : access];
		})
	);
export type Access = ReturnType<typeof accessTo>;

export const accessIn = (
	kit: Kit,
	entries: readonly Entry[],
	drafts: Drafts,
	record: object | null,
	person: string
) => {
	const typed = valuesIn(entries, drafts, record);
	const stored = record === null ? typed : (record as Values);
	return {
		before: accessTo(kit, entries, person, [stored]),
		now: accessTo(kit, entries, person, [stored, typed])
	};
};

export const openIn = (entries: readonly Entry[], access: Access) =>
	entries.filter(({ field: { id } }) => access.get(id) === 'open');

export const changedIn = (entries: readonly Entry[], drafts: Drafts, before: Drafts) =>
	entries.flatMap(({ field: { id } }) => (drafts[id] === before[id] ? [] : [id]));

const missing = ({ kind, title }: AnyBoundField) =>
	kind === 'choice' || kind === 'relation'
		? `${chooseOne(title)}.`
		: `Enter ${withArticle(title.toLowerCase())}.`;

export const problemsIn = (
	action: AnyAction,
	open: readonly Entry[],
	drafts: Drafts
): readonly Problem[] => {
	const typed = Object.fromEntries(open.map((entry) => [entry.field.id, parsed(entry, drafts)]));
	const own = open.flatMap(({ field }): readonly Problem[] => {
		const { id, optional } = field;
		const isEmpty = (drafts[id] ?? '').trim() === '';
		if (!isEmpty) return typed[id] === undefined ? [{ inputs: [id], message: field.invalid }] : [];
		const waits = field.followed(drafts).waitsFor !== undefined;
		return optional || waits ? [] : [{ inputs: [id], message: missing(field) }];
	});
	const named = new Set(own.flatMap(({ inputs }) => inputs));
	const foreseen = foreseenIn(action, typed)
		.filter(({ at }) => !at.some((input) => named.has(input)))
		.map(({ at, text }) => ({ inputs: at, message: text }));
	return [...own, ...foreseen];
};

const orNull = ({ field: { schema } }: Entry, value: unknown) =>
	value ?? (acceptsNull(schema) ? null : undefined);

export const lockedIn = (
	entries: readonly Entry[],
	{ before, now }: ReturnType<typeof accessIn>,
	untouched: Drafts,
	record: object | null
): Values =>
	Object.fromEntries(
		entries.flatMap((entry) => {
			const { id, optional } = entry.field;
			if (!entry.asked || entry.mayBeLeftOut || now.get(id) === 'open') return [];
			const isUnknown = before.get(id) === 'hidden' && (record !== null || !optional);
			const value = record === null ? parsed(entry, untouched) : (record as Values)[id];
			return [[id, isUnknown ? undefined : orNull(entry, value)]];
		})
	);

export const typedIn = (
	open: readonly Entry[],
	drafts: Drafts,
	changed: readonly string[]
): Values =>
	Object.fromEntries(
		open.flatMap((entry) => {
			const { id } = entry.field;
			if (entry.mayBeLeftOut && !changed.includes(id)) return [];
			const value = orNull(entry, parsed(entry, drafts));
			return value === undefined ? [] : [[id, value]];
		})
	);
