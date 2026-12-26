import * as Schema from 'effect/Schema';
import {
	acceptsNull,
	foreseenIn,
	initialOf,
	strictest,
	suggestedFor,
	unfitIn,
	unsetOf,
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
	readonly optional: boolean;
	readonly mayBeLeftOut: boolean;
	readonly group: Input['group'];
}

export const entriesOf = (
	kit: Kit,
	action: AnyAction,
	record: object | null = null
): readonly Entry[] => {
	const inputs = kit.inputs(action);
	const stored = valuesOf(record ?? {});
	const isKept = ({ id, draft, parse, schema }: AnyBoundField) =>
		draft(stored[id] as never) !== '' && parse('') === undefined && !acceptsNull(schema);
	const shown = action.shows.filter((id) => !(id in inputs));
	return [
		...shown.map((id) => ({
			field: kit.field(id),
			asked: false,
			optional: false,
			mayBeLeftOut: true,
			group: undefined
		})),
		...Object.values(inputs).map((field) => {
			const { mayBeLeftOut, group } = field as unknown as Input;
			const optional = field.optional && !(mayBeLeftOut && isKept(field));
			return { field, asked: true, optional, mayBeLeftOut, group };
		})
	];
};

const accepts = ({ field: { schema } }: Entry, value: unknown) =>
	Schema.is(Schema.toType(schema))(value);

const startOf = (entry: Entry, { record, withheld = [] }: State) => {
	const { id, draft, empty } = entry.field;
	const { [id]: value } = valuesOf(record);
	const isUnset = value === undefined || (value === null && !accepts(entry, null));
	return entry.asked && isUnset && !withheld.includes(id) ? empty : draft(value as never);
};

export const draftsOf = (entries: readonly Entry[], state: State | null): Drafts =>
	Object.fromEntries(
		entries.map((entry) => [
			entry.field.id,
			state === null ? entry.field.empty : startOf(entry, state)
		])
	);

const parsed = ({ field }: Entry, drafts: Drafts) => field.parse(drafts[field.id] ?? '');

const orNull = (entry: Entry, value: unknown) => value ?? (accepts(entry, null) ? null : undefined);

const isEmpty = ({ field: { id } }: Entry, drafts: Drafts) => (drafts[id] ?? '').trim() === '';

interface Untouched {
	readonly value: unknown;
}

const storedAs = (
	entry: Entry,
	drafts: Drafts,
	states: readonly State[]
): Untouched | undefined => {
	const { id } = entry.field;
	const state = states.find(
		(state) => id in state.record && startOf(entry, state) === (drafts[id] ?? '')
	);
	return state && { value: valuesOf(state.record)[id] };
};

const sentOf = (entry: Entry, drafts: Drafts, states: readonly State[]) => {
	const stored = storedAs(entry, drafts, states);
	if (stored && accepts(entry, stored.value)) return stored.value;
	const value = parsed(entry, drafts);
	return isEmpty(entry, drafts) ? orNull(entry, value) : value;
};

const valuesIn = (
	kit: Kit,
	entries: readonly Entry[],
	drafts: Drafts,
	states: readonly State[] = []
): Values => {
	const { fields } = kit.resource.schema;
	const madeFor = ({ field: { id, empty, schema } }: Entry): Untouched | undefined =>
		drafts[id] === empty ? { value: initialOf(fields[id] ?? schema) } : undefined;
	const valueOf = (entry: Entry) => {
		const isNew = states.length === 0;
		const isKnown = isNew || states.some(({ record }) => entry.field.id in record);
		if (!isKnown && isEmpty(entry, drafts)) return undefined;
		const sent = sentOf(entry, drafts, states);
		const untouched = isNew ? madeFor(entry) : storedAs(entry, drafts, states);
		return untouched && (entry.mayBeLeftOut || sent === undefined) ? untouched.value : sent;
	};
	return {
		...states[0]?.record,
		...Object.fromEntries(entries.map((entry) => [entry.field.id, valueOf(entry)]))
	};
};

const accessTo = (
	kit: Kit,
	entries: readonly Entry[],
	person: string,
	statesFor: (entry: Entry) => ReadonlyArray<readonly [values: object, state?: State]>
) =>
	new Map(
		entries.map((entry) => {
			const { asked, field } = entry;
			const { id } = field;
			const access = strictest(
				statesFor(entry).map(([values, state]) => kit.accessOf(id, person, valuesOf(values), state))
			);
			return [id, access === 'open' && !asked ? 'readOnly' : access];
		})
	);
export type Access = ReturnType<typeof accessTo>;

const unsetFor = ({ resource }: Kit) =>
	Object.fromEntries(
		Object.entries(resource.schema.fields).map(([id, schema]) => [id, unsetOf(schema)])
	);

export const accessIn = (
	kit: Kit,
	entries: readonly Entry[],
	drafts: Drafts,
	person: string,
	row: State | null,
	newest: State | null
) => {
	const stored = [newest, row].flatMap((state) => state ?? []);
	const known = stored.map((state) => [state.record, state] as const);
	const typed = valuesIn(kit, entries, drafts, stored);
	const state = newest ?? row ?? undefined;
	const kept = state ? valuesOf(state.record) : valuesIn(kit, entries, draftsOf(entries, null));
	const own = state ? kept : unsetFor(kit);
	const accessWithout = (dropped: readonly string[]) => {
		const values = { ...typed, ...Object.fromEntries(dropped.map((id) => [id, kept[id]])) };
		return accessTo(kit, entries, person, ({ field: { id } }) => [
			...known,
			[{ ...values, [id]: own[id] }, state]
		]);
	};
	const typedOver = entries.flatMap(({ asked, field: { id } }) =>
		asked && typed[id] !== kept[id] ? [id] : []
	);
	const closedAmong = (access: Access, among: readonly string[]) =>
		among.filter((id) => access.get(id) !== 'open');
	const droppedAfter = (dropped: readonly string[]): readonly string[] => {
		const next = [...new Set([...dropped, ...closedAmong(accessWithout(dropped), typedOver)])];
		return next.length === dropped.length ? dropped : droppedAfter(next);
	};
	const closing = droppedAfter([]);
	const dropped = closing.reduce((left, id) => {
		const fewer = left.filter((each) => each !== id);
		const sent = typedOver.filter((each) => !fewer.includes(each));
		return closedAmong(accessWithout(fewer), sent).length === 0 ? fewer : left;
	}, closing);
	const now: Access = new Map(
		[...accessWithout(dropped)].map(([id, access]) => [
			id,
			access === 'open' && dropped.includes(id) ? 'readOnly' : access
		])
	);
	return {
		values: { ...typed, ...Object.fromEntries(dropped.map((id) => [id, kept[id]])) },
		newest: newest ? accessTo(kit, entries, person, () => [[newest.record, newest]]) : now,
		now
	};
};

type Found = ReturnType<typeof accessIn>;

export const openIn = (entries: readonly Entry[], access: Access) =>
	entries.filter(({ field: { id } }) => access.get(id) === 'open');

export const changedIn = (
	entries: readonly Entry[],
	drafts: Drafts,
	before: Readonly<Record<string, string | undefined>>
) => entries.flatMap(({ field: { id } }) => (drafts[id] === before[id] ? [] : [id]));

const missing = ({ kind, title }: AnyBoundField) =>
	kind === 'choice' || kind === 'relation' || kind === 'boolean'
		? `${chooseOne(title)}.`
		: `Enter ${withArticle(title.toLowerCase())}.`;

const allParsed = (entries: readonly Entry[], drafts: Drafts): Values =>
	Object.fromEntries(entries.map((entry) => [entry.field.id, parsed(entry, drafts)]));

export const suggestedIn = (
	action: AnyAction,
	free: readonly Entry[],
	open: readonly Entry[],
	before: Drafts,
	drafts: Drafts
): Drafts => {
	const earlier = allParsed(open, before);
	const typed = allParsed(open, drafts);
	return Object.fromEntries(
		free.flatMap(({ field: { id, draft } }) => {
			const value = suggestedFor(action, id, typed);
			const isNew = value !== undefined && value !== suggestedFor(action, id, earlier);
			return isNew ? [[id, draft(value as never)]] : [];
		})
	);
};

export const problemsIn = (
	action: AnyAction,
	open: readonly Entry[],
	drafts: Drafts
): readonly Problem[] => {
	const typed = allParsed(open, drafts);
	const own = open.flatMap((entry): readonly Problem[] => {
		const { field, optional } = entry;
		const { id, maxLength = Infinity } = field;
		if (!isEmpty(entry, drafts)) {
			if (typed[id] === undefined) return [{ inputs: [id], message: field.invalid }];
			const isLong = (drafts[id] ?? '').length > maxLength;
			return isLong ? [{ inputs: [id], message: `Shorten this to ${maxLength} characters.` }] : [];
		}
		const waits = field.followed(drafts).waitsFor !== undefined;
		return optional || waits ? [] : [{ inputs: [id], message: missing(field) }];
	});
	const named = new Set(own.flatMap(({ inputs }) => inputs));
	const foreseen = foreseenIn(action, typed)
		.filter(({ at }) => !at.some((input) => named.has(input)))
		.map(({ at, text }) => ({ inputs: at, message: text }));
	return [...own, ...foreseen];
};

export const misfitsIn = (
	kit: Kit,
	entries: readonly Entry[],
	drafts: Drafts,
	{ values, now }: Found,
	stored: object | null
): readonly Problem[] => {
	const made = entries.flatMap((entry) =>
		entry.field.madeOnSave && isEmpty(entry, drafts) ? [entry.field.id] : []
	);
	const isKnown = (id: string) =>
		!made.includes(id) && now.get(id) !== 'hidden' && kit.fits(id, values[id]);
	return unfitIn(kit.resource.checks, values, stored && valuesOf(stored), isKnown).map(
		({ at, text }) => ({ inputs: at.filter((id) => now.get(id) === 'open'), message: text })
	);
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
	const { id, empty } = entry.field;
	if (access === 'hidden' && record !== null) return undefined;
	const value = orNull(entry, record === null ? entry.field.parse(empty) : (record as Values)[id]);
	return accepts(entry, value) ? value : undefined;
};

export const lockedIn = (
	entries: readonly Entry[],
	{ newest, now }: Found,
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
	const unset = unsetFor(kit);
	const asked = entries.filter(({ asked }) => asked);
	const after = (typed: readonly string[]): readonly string[] => {
		const answers = new Map(
			asked.map(({ field: { id } }) => [
				id,
				kit.answersAfter(
					id,
					person,
					{ ...values, [id]: unset[id] },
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
	changed: readonly string[],
	states: readonly State[]
): Values =>
	Object.fromEntries(
		open.flatMap((entry) => {
			const { id } = entry.field;
			if (entry.mayBeLeftOut && !changed.includes(id)) return [];
			const value = sentOf(entry, drafts, states);
			return value === undefined ? [] : [[id, value]];
		})
	);
