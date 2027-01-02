import * as SecureRandom from 'effect/crypto/SecureRandom';
import { memoize } from 'effect/Function';
import {
	fieldsOfPart,
	gathered,
	initialOf,
	isMoved,
	joinedOrder,
	labelOfList,
	linesOf,
	mergedParts,
	namesIn,
	nounOfParts,
	partAt,
	partsById,
	partsChange,
	partsHeldIn,
	partsIn,
	pathOf,
	pathOfPart,
	type Part,
	type PartsSetup
} from '#repo/core/internal';
import type { AnyBoundField } from '#repo/fields/internal';
import {
	draftsOf,
	entriesAmong,
	nestedIn,
	ownerOf,
	ownProblemsIn,
	sentOf,
	staysOut,
	type Drafts,
	type Entry,
	type Problem
} from './entries.ts';
import { valuesOf, type Labels, type Values } from './kit.ts';

export interface PartRow {
	readonly id: string;
	readonly drafts: Drafts;
	readonly removed?: boolean;
}
type Rows = readonly PartRow[];

const RECENT = 8;
const recent = new Map<string, Rows>();

const remembered = (draft: string, rows: Rows) => {
	recent.delete(draft);
	recent.set(draft, rows);
	const [oldest] = recent.keys();
	if (recent.size > RECENT && oldest !== undefined) recent.delete(oldest);
	return rows;
};

export const rowsIn = (draft: string): Rows =>
	draft === '' ? [] : remembered(draft, recent.get(draft) ?? JSON.parse(draft));

export const draftOfRows = (rows: Rows) => {
	const draft = rows.length === 0 ? '' : JSON.stringify(rows);
	if (draft !== '') remembered(draft, rows);
	return draft;
};

export const partIn = (key: string) => partAt(pathOf('', key));
export const inputIn = (key: string) => key.split('.').slice(1).join('.');
export const keyOfPart = (id: string, input?: string) => {
	const part = pathOfPart('', id).slice(1);
	return input === undefined ? part : pathOf(part, input);
};

const isThere = ({ removed }: PartRow) => !removed;
export const thereIn = (rows: Rows) => rows.filter(isThere);

const rowsById = (rows: Rows): ReadonlyMap<string, PartRow> =>
	new Map(rows.map((row) => [row.id, row]));

const asParts = (rows: Rows) => rows as unknown as readonly Part[];

const mergedRow = (held: Values, changed: Values): Values => ({
	...changed,
	drafts: { ...valuesOf(held['drafts'] ?? {}), ...valuesOf(changed['drafts'] ?? {}) }
});

const namesWithin = (label: string | undefined, input: string) =>
	namesIn(namesIn(label).get(input));

export const labelWith = (
	label: string,
	input: string,
	names: Iterable<readonly [string, string]>
) =>
	labelOfList([...namesIn(label), [input, labelOfList([...namesWithin(label, input), ...names])]]);

export const nameIn = (label: string | undefined, input: string, id: string) =>
	namesWithin(label, input).get(id);

export const ordered = (rows: Rows, order: readonly string[]): Rows => {
	const held = rowsById(rows);
	const ids = rows.map(({ id }) => id);
	return joinedOrder(
		order.filter((id) => held.has(id)),
		ids
	).flatMap((id) => held.get(id) ?? []);
};

export type PartDrafts = ReturnType<typeof partDraftsOf>;

export const partDraftsOf = (field: AnyBoundField) => {
	const { id: list, columns, title, parts } = field;
	const setup = partsIn(field.schema) as PartsSetup;
	const fields = fieldsOfPart(setup);
	const noun = nounOfParts(list, setup);
	const inner = entriesAmong(columns);
	const areFiles = columns.some(({ id, kind }) => id === parts?.title && kind === 'file');
	const known = new WeakMap<Part, Drafts>();

	const startOf = (part: Part) => {
		const drafts = known.get(part) ?? draftsOf(inner, { record: part });
		known.set(part, drafts);
		return drafts;
	};
	const isSameRow = (one: Drafts, other: Drafts) =>
		inner.every(({ field: { id } }) => one[id] === other[id]);

	const valueOf = ({ id, drafts }: PartRow, stored: readonly Part[], isNew = false): Part => {
		const same = stored.find((part) => isSameRow(startOf(part), drafts));
		if (same) return same;
		const states = stored.map((record) => ({ record }));
		const flat = Object.fromEntries(
			inner.map((entry) => {
				const { id, empty, schema } = entry.field;
				const sent = sentOf(entry, drafts, states);
				const isUntouched = drafts[id] === empty;
				const isMade = isUntouched && (sent === undefined || (isNew && empty === ''));
				return [id, isMade ? initialOf(schema) : sent];
			})
		);
		const whole = Object.entries(nestedIn(inner, flat)).map(([owner, value]) => {
			const schema = fields[owner];
			const isWhole = schema && linesOf(schema);
			return [owner, isWhole ? gathered(schema, valuesOf(value ?? {})) : value];
		});
		return { ...Object.fromEntries(whole), id };
	};

	const sent = (draft: string, lists: readonly unknown[]) => {
		const held = lists.map((parts) => partsById(partsHeldIn(parts)));
		return thereIn(rowsIn(draft)).map((row) => {
			const stored = held.flatMap((parts) => parts.get(row.id) ?? []);
			return valueOf(row, stored, stored.length === 0);
		});
	};

	const draftOfParts = memoize((parts: readonly Part[]) =>
		draftOfRows(parts.map((part) => ({ id: part.id, drafts: startOf(part) })))
	);
	const draftOf = (value: unknown) => draftOfParts(partsHeldIn(value));

	const fresh = (draft: string) => {
		if (areFiles) return '';
		const left = inner.flatMap(({ field }) =>
			staysOut(field) ? [[field.id, field.empty] as const] : []
		);
		return draftOfRows(
			rowsIn(draft).map(({ drafts }) => ({
				id: SecureRandom.uuidV4Unsafe(),
				drafts: { ...drafts, ...Object.fromEntries(left) }
			}))
		);
	};

	const changesIn = (draft: string, before: string) => {
		const [rows, former] = [rowsIn(draft), rowsIn(before)];
		const held = rowsById(former);
		const there = thereIn(rows);
		return {
			added: there.filter(({ id }) => !held.has(id)),
			changed: there.filter(({ id, drafts }) => {
				const row = held.get(id);
				return row !== undefined && !isSameRow(row.drafts, drafts);
			}),
			removed: rows.filter(({ id, removed }) => removed && held.has(id)),
			moved: isMoved(asParts(former), asParts(there))
		};
	};

	const counts = (draft: string, before: string) => {
		const { added, changed, removed, moved } = changesIn(draft, before);
		const told = [
			[added.length, `${added.length} added`],
			[changed.length, `${changed.length} changed`],
			[removed.length, `${removed.length} removed`],
			[moved ? 1 : 0, 'order changed']
		] as const;
		const named = told.filter(([amount]) => amount > 0);
		return {
			amount: named.reduce((sum, [amount]) => sum + amount, 0),
			text: named.length === 0 ? '' : `${title}: ${named.map(([, text]) => text).join(', ')}`
		};
	};

	const problems = (draft: string, before: string): readonly Problem[] => {
		const { added, changed } = changesIn(draft, before);
		const held = rowsById(rowsIn(before));
		const typedInto = ({ id, drafts }: PartRow) => {
			const former = held.get(id)?.drafts;
			if (!former) return inner;
			const isOther = ({ field }: Entry) => drafts[field.id] !== former[field.id];
			const owners = new Set(inner.filter(isOther).map(ownerOf));
			return inner.filter((entry) =>
				entry.field.language === undefined ? owners.has(ownerOf(entry)) : isOther(entry)
			);
		};
		return thereIn(rowsIn(draft)).flatMap((row) =>
			[...added, ...changed].some(({ id }) => id === row.id)
				? ownProblemsIn(typedInto(row), row.drafts).map(({ inputs, message }) => ({
						inputs: [list],
						keys: inputs.map((input) => keyOfPart(row.id, input)),
						message
					}))
				: []
		);
	};

	const carried = (from: unknown, draft: string, to: unknown) => {
		const [former, latter] = [rowsIn(draftOf(from)), rowsIn(draftOf(to))];
		const mine = rowsIn(draft);
		const change = partsChange<PartRow>(former, mine);
		const kept = rowsById(latter);
		const back = thereIn(mine).filter(({ id }) => id in change.changed && !kept.has(id));
		const all = { ...change, added: asParts([...change.added, ...back]) };
		return draftOfRows(mergedParts(asParts(latter), all, mergedRow) as unknown as Rows);
	};

	const keyAt = (path: string) => {
		const key = path.slice(list.length + 1);
		if (key === '') return '';
		const [id, input] = [partIn(key), inputIn(key)];
		const entry =
			inner.find((entry) => entry.field.id === input) ??
			inner.find((entry) => ownerOf(entry) === input);
		return keyOfPart(id, entry?.field.id);
	};

	const at = (draft: string, key: string, isOrder = false) => {
		const rows = rowsIn(draft);
		if (key === '') return isOrder ? rows.map(({ id }) => id).join('\n') : draft;
		const row = rows.find(({ id }) => id === partIn(key));
		const input = inputIn(key);
		const { drafts, removed } = row ?? {};
		return JSON.stringify([removed, input === '' ? drafts : drafts?.[input]]);
	};

	const toldIn = (problems: readonly Problem[]) =>
		problems.flatMap(({ inputs, keys = [''], message, by }) =>
			inputs.includes(list) ? keys.map((key) => ({ key, text: message, by })) : []
		);

	const refusedIn = (
		refused: ReadonlyArray<{ readonly input: string; readonly message?: string | undefined }>
	): readonly Problem[] =>
		refused
			.filter(({ input }) => input.split('.')[0] === list)
			.map(({ input, message }) => {
				const key = keyAt(input);
				const entry = inner.find((entry) => entry.field.id === inputIn(key));
				return {
					inputs: [list],
					keys: [key],
					message: message ?? (entry?.field ?? field).invalid
				};
			});

	const placesIn = (draft: string, problems: readonly Problem[]) => {
		const ids = thereIn(rowsIn(draft)).map(({ id }) => id);
		const named = toldIn(problems).map(({ key }) => {
			const index = ids.indexOf(partIn(key));
			return { key, name: index < 0 ? noun.other : `${noun.one} ${index + 1}` };
		});
		return named.filter(({ name }, at) => named.findIndex((each) => each.name === name) === at);
	};

	return {
		field: {
			...field,
			empty: '',
			draft: draftOf,
			parse: (draft: string) => thereIn(rowsIn(draft)).map((row) => valueOf(row, []))
		} as AnyBoundField,
		inner,
		noun,
		sent,
		fresh,
		counts,
		problems,
		carried,
		keyAt,
		at,
		toldIn,
		refusedIn,
		placesIn,
		nameAt: (path: string, id: string, ...among: readonly Labels[]) =>
			among
				.map((labels) => nameIn(labels[list], inputIn(path.slice(list.length + 1)), id))
				.find(Boolean),
		total: (draft: string) => thereIn(rowsIn(draft)).length,
		labelsOf: (one: string | undefined, other: string | undefined) =>
			columns
				.filter(({ relation }) => relation)
				.reduce(
					(label, { id }) => labelWith(label, id, namesWithin(other, id)),
					one || labelOfList([])
				)
	};
};
