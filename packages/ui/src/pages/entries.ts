import * as Equal from 'effect/Equal';
import * as Schema from 'effect/Schema';
import {
	acceptsNull,
	changeBetween,
	changedList,
	chosenIn,
	entriesChange,
	foreseenIn,
	gathered,
	idsIn,
	initialOf,
	isMadeAtEachCall,
	labelOfList,
	mergedEntries,
	missingIn,
	namesIn,
	pairsOf,
	partAt,
	strictest,
	suggestedFor,
	unfitIn,
	unsetOf,
	type AnyAction,
	type Access as AccessTo,
	type Input
} from '#repo/core/internal';
import { postalOrder, valueAt, type AnyBoundField } from '#repo/fields/internal';
import type { Brought, Judged } from './in-use.ts';
import { ruleOf } from './late-use.ts';
import type { PartLines } from './part-lines.ts';
import {
	eachText,
	labelsOf,
	valuesOf,
	type AnyRow,
	type Kit,
	type State,
	type Values
} from './kit.ts';

export type Drafts = Readonly<Record<string, string>>;

export interface Problem {
	readonly inputs: readonly string[];
	readonly keys?: readonly string[] | undefined;
	readonly message: string;
	readonly by?: string | undefined;
}

export interface Entry {
	readonly field: AnyBoundField;
	readonly asked: boolean;
	readonly optional: boolean;
	readonly mayBeLeftOut: boolean;
	readonly group: Input['group'];
	readonly lines?: PartLines | undefined;
}
export type LinesFor = (field: AnyBoundField) => PartLines;

export const ownerOf = ({ field: { id, within } }: Entry) => within?.of ?? id;

export const isLine = ({ within, language }: AnyBoundField) =>
	within !== undefined && language === undefined;

export const wholeTitleOf = ({ title, within, language }: AnyBoundField) =>
	within && !language ? `${within.title}, ${title.toLowerCase()}` : title;

const STAY_OUT: readonly string[] = ['slug', 'file'];
export const staysOut = ({ id, kind, madeOnSave, schema }: AnyBoundField) =>
	id === 'id' || STAY_OUT.includes(kind) || madeOnSave || isMadeAtEachCall(schema);

const isSecret = ({ field: { kind } }: Entry) => kind === 'secret';

export const valueIn = (record: object, { id, within }: AnyBoundField) => {
	const values = valuesOf(record);
	return within ? valuesOf(values[within.of] ?? {})[within.code] : values[id];
};

export const nestedIn = (entries: readonly Entry[], flat: Values): Values => {
	const nested: Record<string, unknown> = {};
	for (const entry of entries) {
		const { id, within } = entry.field;
		const owner = ownerOf(entry);
		if (id in flat)
			nested[owner] = within
				? { ...valuesOf(nested[owner] ?? {}), [within.code]: flat[id] }
				: flat[id];
	}
	return nested;
};

export const entriesOf = (
	kit: Kit,
	action: AnyAction,
	record: object | null = null,
	linesFor?: LinesFor,
	asksFiles = false
): readonly Entry[] => {
	const isKept = (field: AnyBoundField) =>
		field.draft(valueIn(record ?? {}, field) as never) !== '' &&
		field.parse('') === undefined &&
		!acceptsNull(field.schema);
	const asked = Object.values(kit.inputs(action)).flatMap((field) => {
		const { mayBeLeftOut, group } = field as unknown as Input;
		const optional = field.optional && !(mayBeLeftOut && isKept(field));
		if (field.kind === 'file' && !asksFiles) return [];
		const lines = field.parts && linesFor?.(field);
		if (field.parts && !lines) return [];
		return [{ field: lines?.field ?? field, asked: true, optional, mayBeLeftOut, group, lines }];
	});
	const shown = action.shows.filter((id) => !asked.some((entry) => ownerOf(entry) === id));
	return inPostalOrder([
		...eachText(shown.map(kit.field)).map((field) => ({
			field,
			asked: false,
			optional: false,
			mayBeLeftOut: true,
			group: undefined
		})),
		...asked
	]);
};

const inPostalOrder = (entries: readonly Entry[]) =>
	entries.flatMap((entry) => {
		if (!isLine(entry.field)) return [entry];
		const lines = entries.filter(
			(other) => isLine(other.field) && ownerOf(other) === ownerOf(entry)
		);
		const at = (code: string) => lines.filter(({ field }) => field.within?.code === code);
		return lines[0] === entry ? postalOrder().flatMap(at) : [];
	});

export const entriesAmong = (fields: readonly AnyBoundField[]): readonly Entry[] =>
	inPostalOrder(
		eachText(fields).map((field) => ({
			field,
			asked: true,
			optional: field.optional,
			mayBeLeftOut: false,
			group: undefined
		}))
	);

export const accepts = ({ field: { schema } }: Entry, value: unknown) =>
	Schema.is(Schema.toType(schema))(value);

const startOf = (entry: Entry, { record, withheld = [] }: State) => {
	const { draft, empty } = entry.field;
	const value = valueIn(record, entry.field);
	const isUnset = value === undefined || (value === null && !accepts(entry, null));
	return entry.asked && isUnset && !withheld.includes(ownerOf(entry))
		? empty
		: draft(value as never);
};

export const draftsOf = (entries: readonly Entry[], state: State | null): Drafts =>
	Object.fromEntries(
		entries.map((entry) => [
			entry.field.id,
			state === null ? entry.field.empty : startOf(entry, state)
		])
	);

export interface Typed {
	readonly drafts: Drafts;
	readonly labels: Readonly<Record<string, string>>;
}

export const carriedOver = (
	entries: readonly Entry[],
	{ drafts, labels }: Typed,
	from: State,
	to: State & Pick<AnyRow, 'labels'>
): Typed => {
	const lists = entries.flatMap(({ field, lines }) => {
		const { id, kind } = field;
		const [former, latter] = [from, to].map(({ record }) => valueIn(record, field));
		if (lines) {
			const draft = lines.carried(former, drafts[id] ?? '', latter);
			return [{ id, draft, label: lines.labelsOf(labelsOf(to)[id], labels[id]) }];
		}
		const typed = field.parse(drafts[id] ?? '');
		if (kind === 'entries') {
			const change = entriesChange(pairsOf(former), pairsOf(typed));
			const draft = field.draft(mergedEntries(pairsOf(latter), change) as never);
			return [{ id, draft, label: '' }];
		}
		if (kind !== 'relations') return [];
		const next = changedList(latter, changeBetween(former, typed));
		const names = [...namesIn(labels[id]), ...namesIn(labelsOf(to)[id])];
		return [{ id, draft: field.draft(idsIn(next) as never), label: labelOfList(names) }];
	});
	return {
		drafts: { ...drafts, ...Object.fromEntries(lists.map(({ id, draft }) => [id, draft])) },
		labels: { ...labels, ...Object.fromEntries(lists.map(({ id, label }) => [id, label])) }
	};
};

export const withoutRefused = (row: AnyRow, rejection: unknown): AnyRow => {
	const chosen = chosenIn(rejection);
	const record = Object.entries(row.record).map(([field, value]) => {
		const removed = chosen.flatMap((each) => (each.field === field ? [each.id] : []));
		return [field, removed.length === 0 ? value : changedList(value, { added: [], removed })];
	});
	return { ...row, record: Object.fromEntries(record) };
};

const parsed = ({ field }: Entry, drafts: Drafts) => field.parse(drafts[field.id] ?? '');

const orNull = (entry: Entry, value: unknown) =>
	value ?? (accepts(entry, null) ? null : isLine(entry.field) ? '' : undefined);

const isEmpty = ({ field: { id } }: Entry, drafts: Drafts) => (drafts[id] ?? '').trim() === '';

interface Untouched {
	readonly value: unknown;
}

const storedAs = (
	entry: Entry,
	drafts: Drafts,
	states: readonly State[]
): Untouched | undefined => {
	const { field } = entry;
	const state = states.find(
		(state) => ownerOf(entry) in state.record && startOf(entry, state) === (drafts[field.id] ?? '')
	);
	return state && { value: valueIn(state.record, field) };
};

export const sentOf = (entry: Entry, drafts: Drafts, states: readonly State[]) => {
	const stored = storedAs(entry, drafts, states);
	if (stored && accepts(entry, stored.value)) return stored.value;
	const { field, lines } = entry;
	const held = states.map(({ record }) => valueIn(record, field));
	const value = lines ? lines.sent(drafts[field.id] ?? '', held) : parsed(entry, drafts);
	return isEmpty(entry, drafts) ? orNull(entry, value) : value;
};

const valuesIn = (
	kit: Kit,
	entries: readonly Entry[],
	drafts: Drafts,
	states: readonly State[] = []
): Values => {
	const { fields } = kit.resource.schema;
	const madeFor = (entry: Entry): Untouched | undefined => {
		const { id, empty } = entry.field;
		const { schema } = ownerOf(entry) in fields ? kit.field(id) : entry.field;
		return drafts[id] === empty ? { value: initialOf(schema) } : undefined;
	};
	const valueOf = (entry: Entry) => {
		const isNew = states.length === 0;
		const isKnown = isNew || states.some(({ record }) => ownerOf(entry) in record);
		if (!isKnown && isEmpty(entry, drafts)) return undefined;
		const sent = sentOf(entry, drafts, states);
		const untouched = isNew ? madeFor(entry) : storedAs(entry, drafts, states);
		return untouched && (entry.mayBeLeftOut || sent === undefined) ? untouched.value : sent;
	};
	const flat = Object.fromEntries(entries.map((entry) => [entry.field.id, valueOf(entry)]));
	const nested = nestedIn(entries, flat);
	const whole = entries
		.filter(({ field }) => isLine(field))
		.map(ownerOf)
		.map((owner) => [owner, gathered(fields[owner], valuesOf(nested[owner] ?? {}))] as const);
	return { ...states[0]?.record, ...nested, ...Object.fromEntries(whole) };
};

const accessTo = (
	kit: Kit,
	entries: readonly Entry[],
	person: string,
	statesFor: (entry: Entry) => ReadonlyArray<readonly [values: object, state?: State]>
) =>
	new Map(
		entries.flatMap((entry) => {
			const owner = ownerOf(entry);
			const strict = strictest(
				statesFor(entry).map(([values, state]) =>
					kit.accessOf(owner, person, valuesOf(values), state)
				)
			);
			const access = strict === 'open' && !entry.asked ? 'readOnly' : strict;
			return [owner, entry.field.id].map((id) => [id, access] as const);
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
	newest: State | null,
	shown: readonly string[] = [],
	sets: object = {},
	brought: Brought = {}
) => {
	const { schema } = kit.resource;
	const stored = [newest, row].flatMap((state) => state ?? []);
	const known = stored.map((state) => [state.record, state] as const);
	const typed = valuesIn(kit, entries, drafts, stored);
	const state = newest ?? row ?? undefined;
	const kept = state ? valuesOf(state.record) : valuesIn(kit, entries, draftsOf(entries, null));
	const own = state ? kept : unsetFor(kit);
	const inputs = [...new Set(entries.flatMap((entry) => (entry.asked ? [ownerOf(entry)] : [])))];
	const rule = ruleOf({ schema });
	const asks = { person, held: state && kept, state, known, inputs, sets, shown, brought };
	const usedWithout = (dropped: readonly string[]) => {
		const values = { ...typed, ...Object.fromEntries(dropped.map((id) => [id, kept[id]])) };
		const used: Judged = rule?.usedIn(kit, values, asks) ?? { values };
		const isTyped = (id: string) => !used.out?.includes(id) && !Equal.equals(values[id], kept[id]);
		return { ...used, typedOver: inputs.filter(isTyped) };
	};
	const accessWithout = (dropped: readonly string[], among = entries) => {
		const { values, statesOf } = usedWithout(dropped);
		return accessTo(kit, among, person, (entry) => {
			const owner = ownerOf(entry);
			const next = { ...values, [owner]: own[owner] };
			return statesOf?.(owner, next) ?? [...known, [next, state]];
		});
	};
	const closedAmong = (access: Access, among: readonly string[]) =>
		among.filter((id) => access.get(id) !== 'open');
	const droppedAfter = (dropped: readonly string[]): readonly string[] => {
		const next = [
			...new Set([
				...dropped,
				...closedAmong(accessWithout(dropped), usedWithout(dropped).typedOver)
			])
		];
		return next.length === dropped.length ? dropped : droppedAfter(next);
	};
	const closing = droppedAfter([]);
	const dropped = closing.reduce((left, id) => {
		const fewer = left.filter((each) => each !== id);
		const { typedOver } = usedWithout(fewer);
		return closedAmong(accessWithout(fewer), typedOver).length === 0 ? fewer : left;
	}, closing);
	const now = accessWithout(
		dropped,
		entries.map((entry) => ({ ...entry, asked: entry.asked && !dropped.includes(ownerOf(entry)) }))
	);
	return {
		...usedWithout(dropped),
		newest: newest ? accessTo(kit, entries, person, () => [[newest.record, newest]]) : now,
		now
	};
};

export type Found = ReturnType<typeof accessIn>;

export const openIn = (entries: readonly Entry[], access: Access) =>
	entries.filter(({ field: { id } }) => access.get(id) === 'open');

export const changedIn = (
	entries: readonly Entry[],
	drafts: Drafts,
	before: Readonly<Record<string, string | undefined>>
) =>
	entries.flatMap(({ field: { id }, lines }) => {
		const [draft = '', former = ''] = [drafts[id], before[id]];
		const isSame = lines ? lines.counts(draft, former).amount === 0 : drafts[id] === before[id];
		return isSame ? [] : [id];
	});

export const languagesIn = (entries: readonly Entry[]) => {
	const languages = entries.flatMap(({ field: { language } }) => language ?? []);
	return languages.filter(
		({ code }, index) => languages.findIndex((each) => each.code === code) === index
	);
};

export const lackingIn = (entries: readonly Entry[], drafts: Drafts) =>
	entries.filter(
		(entry) =>
			entry.field.language !== undefined &&
			isEmpty(entry, drafts) &&
			entries.some((other) => ownerOf(other) === ownerOf(entry) && !isEmpty(other, drafts))
	);

export const valuesAt = (entries: readonly Entry[], drafts: Drafts): Values =>
	nestedIn(
		entries,
		Object.fromEntries(entries.map((entry) => [entry.field.id, parsed(entry, drafts)]))
	);

export const suggestedIn = (
	action: AnyAction,
	free: readonly Entry[],
	anew: readonly string[],
	before: Values,
	drafts: Drafts,
	valuesWith: (drafts: Drafts) => Values
): Drafts =>
	free.reduce((drafts, entry) => {
		const { field } = entry;
		const owner = ownerOf(entry);
		if (typeof action.suggests[owner] === 'string') return drafts;
		const [former, now = ''] = [before, valuesWith(drafts)].map((values) => {
			const value = valueIn({ [owner]: suggestedFor(action, owner, values, field) }, field);
			return value == null ? '' : field.draft(value as never);
		});
		return now === former && !anew.includes(field.id) ? drafts : { ...drafts, [field.id]: now };
	}, drafts);

export const ownProblemsIn = (open: readonly Entry[], drafts: Drafts): readonly Problem[] =>
	open.flatMap((entry): readonly Problem[] => {
		const { field, optional } = entry;
		const { id, maxLength = Infinity } = field;
		if (!isEmpty(entry, drafts)) {
			if (parsed(entry, drafts) === undefined) return [{ inputs: [id], message: field.invalid }];
			const isLong = (drafts[id] ?? '').length > maxLength;
			const most = maxLength.toLocaleString('en');
			return isLong ? [{ inputs: [id], message: `Shorten this to ${most} characters.` }] : [];
		}
		const waits = field.followed(drafts).waitsFor !== undefined;
		const isLeftOut =
			isLine(field) &&
			field.nullable &&
			open.every((other) => ownerOf(other) !== ownerOf(entry) || isEmpty(other, drafts));
		const isKept = isSecret(entry) && entry.mayBeLeftOut;
		return optional || waits || isLeftOut || isKept
			? []
			: [{ inputs: [id], message: missingIn(field) }];
	});

export const problemsIn = (
	action: AnyAction,
	open: readonly Entry[],
	drafts: Drafts,
	before: Drafts
): readonly Problem[] => {
	const inLines = open.flatMap(
		({ field: { id }, lines }) => lines?.problems(drafts[id] ?? '', before[id] ?? '') ?? []
	);
	const changed = changedIn(open, drafts, before);
	const touched = new Set(
		open.flatMap(({ field: { id }, group }) => (group && changed.includes(id) ? [group.id] : []))
	);
	const isSent = ({ field: { id }, mayBeLeftOut, group }: Entry) =>
		changed.includes(id) || !(mayBeLeftOut || (group?.mayBeLeftOut && !touched.has(group.id)));
	const plain = open.filter((entry) => !entry.lines && isSent(entry));
	const own = [...ownProblemsIn(plain, drafts), ...inLines];
	const named = new Set(own.flatMap(({ inputs }) => inputs));
	const foreseen = foreseenIn(action, valuesAt(open, drafts))
		.filter(({ at }) => !at.some((input) => named.has(input)))
		.map(({ at, text }) => ({ ...placeOf(open, at), message: text }));
	return [...own, ...foreseen];
};

export const placeOf = (open: readonly Entry[], at: readonly string[]) => {
	const [inputs, keys] = [new Set<string>(), new Set<string>()];
	for (const path of at) {
		const [owner] = path.split('.');
		const isNamed = open.some(({ field: { id }, lines }) => id === path && !lines);
		const holder = open.find(
			({ field: { id, kind }, lines }) => (lines || kind === 'entries') && id === owner
		);
		if (isNamed) inputs.add(path);
		else if (holder?.lines) {
			inputs.add(holder.field.id);
			keys.add(holder.lines.keyAt(path));
		} else if (holder) {
			inputs.add(holder.field.id);
			keys.add(partAt(path));
		}
	}
	return { inputs: [...inputs], keys: keys.size === 0 ? undefined : [...keys] };
};

export const misfitsIn = (
	kit: Kit,
	entries: readonly Entry[],
	drafts: Drafts,
	found: Found,
	stored: object | null
): readonly Problem[] => {
	const { values, now, typedOver, misusedBy, leadOf } = found;
	const made = entries.flatMap((entry) =>
		entry.field.madeOnSave && isEmpty(entry, drafts) ? [entry.field.id] : []
	);
	const isKnown = (id: string) =>
		!made.includes(id) && now.get(id) !== 'hidden' && kit.fits(id, values[id]);
	const open = openIn(entries, now);
	return [
		...(misusedBy?.(typedOver, isKnown) ?? []),
		...unfitIn(kit.resource.checks, values, stored && valuesOf(stored), isKnown)
	].map(({ at, text }) => ({ ...placeOf(open, leadOf ? at.map(leadOf) : at), message: text }));
};

export const stillTold = (
	{ inputs, keys, by }: Problem,
	open: readonly Entry[],
	touched: readonly string[],
	former: Drafts,
	drafts: Drafts
) => {
	const [input = ''] = inputs;
	const lines = open.find(({ field: { id } }) => id === input)?.lines;
	const valueOf = (draft = '', key: string) =>
		lines ? lines.at(draft, key, by !== undefined) : valueAt(draft, key);
	return keys && touched.includes(input)
		? keys.every((key) => valueOf(former[input], key) === valueOf(drafts[input], key))
		: !inputs.some((id) => touched.includes(id));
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

export const storedIn = (entry: Entry, access: AccessTo | undefined, record: object | null) => {
	const { empty } = entry.field;
	if (access === 'hidden' && record !== null) return undefined;
	const value = orNull(
		entry,
		record === null ? entry.field.parse(empty) : valueIn(record, entry.field)
	);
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
			asked.map(ownerOf).map((id) => [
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
			const comes = answers
				.get(ownerOf(entry))
				?.some((access) => access === 'open' || storedIn(entry, access, null) !== undefined);
			return comes ? [entry.field.id] : [];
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
