import * as Schema from 'effect/Schema';
import {
	acceptsNull,
	foreseenIn,
	initialOf,
	strictest,
	withArticle,
	type AnyAction,
	type Access as AccessTo,
	type Input
} from '#repo/core';
import { chooseOne, type AnyBoundField } from '#repo/fields';
import { valuesOf, type Kit, type State, type Values } from './kit.ts';

export type Drafts = Readonly<Record<string, string>>;

export interface Problem {
	readonly inputs: readonly string[];
	readonly message: string;
}

export interface Entry {
	readonly field: AnyBoundField;
	readonly asked: boolean;
	readonly mayBeLeftOut: boolean;
	readonly group: Input['group'];
}

export const entriesOf = (kit: Kit, action: AnyAction): readonly Entry[] => {
	const inputs = kit.inputs(action);
	const shown = action.shows.filter((id) => !(id in inputs));
	return [
		...shown.map((id) => ({
			field: kit.field(id),
			asked: false,
			mayBeLeftOut: true,
			group: undefined
		})),
		...Object.values(inputs).map((field) => {
			const { mayBeLeftOut, group } = field as unknown as Input;
			return { field, asked: true, mayBeLeftOut, group };
		})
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

const orNull = ({ field: { schema } }: Entry, value: unknown) =>
	value ?? (acceptsNull(schema) ? null : undefined);

const isEmpty = ({ field: { id } }: Entry, drafts: Drafts) => (drafts[id] ?? '').trim() === '';

type Drawn = readonly [draft: string, value: unknown];

const drawnFrom = (kit: Kit, { field }: Entry, states: readonly State[]): readonly Drawn[] => {
	const { id, empty, schema } = field;
	if (states.length === 0) return [[empty, initialOf(kit.resource.schema.fields[id] ?? schema)]];
	return states.flatMap(({ record }) => {
		const { [id]: value } = valuesOf(record);
		return id in record ? [[field.draft(value as never), value] as const] : [];
	});
};

const valuesIn = (
	kit: Kit,
	entries: readonly Entry[],
	drafts: Drafts,
	states: readonly State[] = []
): Values => ({
	...states[0]?.record,
	...Object.fromEntries(
		entries.map((entry) => {
			const { id } = entry.field;
			const drawn = drawnFrom(kit, entry, states);
			if (drawn.length === 0 && isEmpty(entry, drafts)) return [id, undefined];
			const value = parsed(entry, drafts);
			const typed = isEmpty(entry, drafts) ? orNull(entry, value) : value;
			const untouched = drawn.find(([draft]) => draft === (drafts[id] ?? ''));
			const isSent = !entry.mayBeLeftOut && typed !== undefined;
			return [id, untouched && !isSent ? untouched[1] : typed];
		})
	)
});

const accessTo = (
	kit: Kit,
	entries: readonly Entry[],
	person: string,
	statesFor: (entry: Entry) => readonly State[]
) =>
	new Map(
		entries.map((entry) => {
			const { asked, field } = entry;
			const { id } = field;
			const access = strictest(
				statesFor(entry).map(({ record, withheld }) =>
					kit.accessOf(id, person, valuesOf(record), withheld)
				)
			);
			return [id, access === 'open' && !asked ? 'readOnly' : access];
		})
	);
export type Access = ReturnType<typeof accessTo>;

export const accessIn = (
	kit: Kit,
	entries: readonly Entry[],
	drafts: Drafts,
	person: string,
	row: State | null,
	newest: State | null
) => {
	const stored = [row, newest].flatMap((state) => state ?? []);
	const typed = valuesIn(kit, entries, drafts, stored);
	const before = row ? valuesOf(row.record) : valuesIn(kit, entries, draftsOf(entries, null));
	const typedElsewhere = ({ field: { id } }: Entry): State => ({
		record: { ...typed, [id]: before[id] }
	});
	return {
		newest: accessTo(kit, entries, person, (entry) => [newest ?? typedElsewhere(entry)]),
		now: accessTo(kit, entries, person, (entry) => [...stored, typedElsewhere(entry)])
	};
};

export const openIn = (entries: readonly Entry[], access: Access) =>
	entries.filter(({ field: { id } }) => access.get(id) === 'open');

export const changedIn = (
	entries: readonly Entry[],
	drafts: Drafts,
	before: Readonly<Record<string, string | undefined>>
) => entries.flatMap(({ field: { id } }) => (drafts[id] === before[id] ? [] : [id]));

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
	const own = open.flatMap((entry): readonly Problem[] => {
		const { field } = entry;
		const { id, optional } = field;
		if (!isEmpty(entry, drafts))
			return typed[id] === undefined ? [{ inputs: [id], message: field.invalid }] : [];
		const waits = field.followed(drafts).waitsFor !== undefined;
		return optional || waits ? [] : [{ inputs: [id], message: missing(field) }];
	});
	const named = new Set(own.flatMap(({ inputs }) => inputs));
	const foreseen = foreseenIn(action, typed)
		.filter(({ at }) => !at.some((input) => named.has(input)))
		.map(({ at, text }) => ({ inputs: at, message: text }));
	return [...own, ...foreseen];
};

export const sentIn = (
	entries: readonly Entry[],
	changed: readonly string[],
	record: object | null
) => {
	const touched = entries.flatMap(({ field: { id }, group }) =>
		group && changed.includes(id) ? [group.id] : []
	);
	return entries.filter(
		({ group }) => !group || touched.includes(group.id) || (record !== null && !group.mayBeLeftOut)
	);
};

const storedIn = (entry: Entry, access: AccessTo | undefined, record: object | null) => {
	const { id, empty, schema } = entry.field;
	if (access === 'hidden' && record !== null) return undefined;
	const value = orNull(entry, record === null ? entry.field.parse(empty) : (record as Values)[id]);
	return Schema.is(Schema.toType(schema))(value) ? value : undefined;
};

export const lockedIn = (
	entries: readonly Entry[],
	{ newest, now }: ReturnType<typeof accessIn>,
	record: object | null
): Values =>
	Object.fromEntries(
		entries.flatMap((entry) => {
			const { id } = entry.field;
			return !entry.asked || entry.mayBeLeftOut || now.get(id) === 'open'
				? []
				: [[id, storedIn(entry, newest.get(id), record)]];
		})
	);

export const mayComeIn = (kit: Kit, entries: readonly Entry[], person: string) => {
	const values = valuesIn(kit, entries, draftsOf(entries, null));
	const asked = entries.filter(({ asked }) => asked);
	const after = (typed: readonly string[]): readonly string[] => {
		const answers = new Map(
			asked.map(({ field: { id } }) => [
				id,
				kit.answersAfter(
					id,
					person,
					values,
					typed.filter((other) => other !== id)
				)
			])
		);
		const open = [...answers].flatMap(([id, found]) => (found.includes('open') ? [id] : []));
		if (open.length > typed.length) return after(open);
		return asked.flatMap((entry) => {
			const { id } = entry.field;
			const comes = answers
				.get(id)
				?.some((access) => access === 'open' || storedIn(entry, access, null) !== undefined);
			return comes ? [id] : [];
		});
	};
	return after([]);
};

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
