import * as Equal from 'effect/Equal';
import type * as Schema from 'effect/Schema';
import { acceptsNull } from './ast.ts';
import { byKey, holdsEntries, isEntriesChange, mergedEntries, pairsOf } from './entries.ts';
import { textsOf, valuesIn } from './languages.ts';
import { linesOf } from './lines.ts';
import {
	byId,
	fieldsOfPart,
	isMoved,
	isPartsChange,
	mergedParts,
	partsIn,
	partsOf,
	type Part
} from './part-list.ts';
import { changedList, isListChange } from './reference-list.ts';

type Fields = Schema.Struct.Fields;
type Values = Readonly<Record<string, unknown>>;

const MARKS: Readonly<Record<string, string>> = { '%': '%25', '.': '%2E' };
const MARKED: Readonly<Record<string, string>> = { '%25': '%', '%2E': '.' };

export const pathOf = (field: string, step: string) => `${field}.${step}`;

export const pathOfPart = (list: string, id: string) =>
	pathOf(
		list,
		id.replace(/[%.]/g, (mark) => MARKS[mark] ?? mark)
	);

export const partAt = (path: string) =>
	(path.split('.')[1] ?? '').replace(/%25|%2E/g, (mark) => MARKED[mark] ?? mark);

export const pathsOf = (field: string, schema: Schema.Constraint | undefined) => {
	const texts = textsOf(schema);
	return texts.length === 0 ? [field] : texts.map(({ code }) => pathOf(field, code));
};

export const searchedPathsOf = (field: string, schema: Schema.Constraint | undefined) => {
	const unread = (schema && linesOf(schema))?.filter(({ searched }) => !searched) ?? [];
	return pathsOf(field, schema).filter(
		(path) => !unread.some(({ code }) => path === pathOf(field, code))
	);
};

export const pathsAt = (
	fields: Fields,
	[field = '', ...within]: readonly string[],
	values: Values = {}
): readonly string[] => {
	if (!Object.hasOwn(fields, field)) return [];
	const paths = pathsOf(field, fields[field]);
	const [step = '', ...others] = within;
	const pair = holdsEntries(fields[field]) && pairsOf(values[field])[Number(step || Number.NaN)];
	if (pair && typeof pair.key === 'string') return [pathOfPart(field, pair.key)];
	const parts = partsIn(fields[field]);
	const part = parts && partsOf(values[field])[Number(step || Number.NaN)];
	if (!parts || typeof part?.id !== 'string') {
		const path = pathOf(field, step);
		return paths.includes(path) ? [path] : paths;
	}
	const own = pathOfPart(field, part.id);
	const inner = pathsAt(fieldsOfPart(parts), others, part);
	return inner.length === 0 ? [own] : inner.map((path) => pathOf(own, path));
};

export const ownerOf = (fields: Fields, path: string) => {
	const [first = path] = path.split('.');
	return !Object.hasOwn(fields, path) && Object.hasOwn(fields, first) ? first : path;
};

const entriesIn = (
	fields: Fields,
	values: object
): ReadonlyArray<readonly [path: string, value: unknown]> =>
	Object.entries(values).flatMap(([field, value]) => {
		const texts = textsOf(fields[field]);
		const found = value === null ? blankOf(texts) : valuesIn(value);
		if (texts.length > 0)
			return texts.flatMap(({ code }) =>
				code in found ? [[pathOf(field, code), found[code]] as const] : []
			);
		if (holdsEntries(fields[field])) {
			const pairs = isEntriesChange(value) ? value.set : pairsOf(value);
			return [
				...(isEntriesChange(value) ? [] : [[field, value] as const]),
				...pairs.map((pair) => [pathOfPart(field, pair.key), pair.value] as const)
			];
		}
		const parts = partsIn(fields[field]);
		if (!parts) return [[field, value] as const];
		const inner = fieldsOfPart(parts);
		const within = (id: string, held: object) =>
			entriesIn(inner, held).map(
				([path, value]) => [pathOf(pathOfPart(field, id), path), value] as const
			);
		const whole = ({ id, ...held }: Part) => [
			[pathOfPart(field, id), { id, ...held }] as const,
			...within(id, held)
		];
		return isPartsChange(value)
			? [
					...value.added.flatMap(whole),
					...Object.entries(value.changed).flatMap(([id, held]) => within(id, held))
				]
			: [[field, value] as const, ...partsOf(value).flatMap(whole)];
	});

export const spread = (fields: Fields, values: object): Values =>
	Object.fromEntries(entriesIn(fields, values));

type Texts = ReturnType<typeof textsOf>;

const blankOf = (texts: Texts): Values => Object.fromEntries(texts.map(({ code }) => [code, '']));

export const gathered = (schema: Schema.Constraint | undefined, values: Values): Values | null => {
	if (!schema || !linesOf(schema)) return values;
	const written = Object.entries(values).filter(([, text]) => text !== undefined);
	const whole = { ...blankOf(textsOf(schema)), ...Object.fromEntries(written) };
	const isBlank = Object.values(whole).every((text) => text === '');
	return isBlank && acceptsNull(schema) ? null : whole;
};

export const mergedInto = (fields: Fields, stored: Values, changes: object): Values =>
	Object.fromEntries(
		Object.entries(changes).map(([field, value]) => {
			const parts = partsIn(fields[field]);
			if (parts) {
				const inner = fieldsOfPart(parts);
				return [
					field,
					isPartsChange(value)
						? mergedParts(partsOf(stored[field]), value, (held, changed) =>
								mergedInto(inner, held, changed)
							)
						: value
				];
			}
			if (isListChange(value)) return [field, changedList(stored[field], value)];
			if (holdsEntries(fields[field]) && isEntriesChange(value))
				return [field, mergedEntries(pairsOf(stored[field]), value)];
			const isWhole = value === null || textsOf(fields[field]).length === 0;
			return [
				field,
				isWhole
					? value
					: gathered(fields[field], { ...valuesIn(stored[field]), ...valuesIn(value) })
			];
		})
	);

export interface Difference {
	readonly path: string;
	readonly field: string;
	readonly before: unknown;
	readonly after: unknown;
	readonly part?: { readonly before: Part | undefined; readonly after: Part | undefined };
}

const partsDiffering = (
	list: string,
	fields: Fields,
	former: readonly Part[],
	latter: readonly Part[]
): readonly Difference[] => {
	const [held, kept] = [byId(former), byId(latter)];
	return [
		...latter.flatMap((after): readonly Difference[] => {
			const before = held.get(after.id);
			const path = pathOfPart(list, after.id);
			if (!before) return [{ path, field: list, before, after, part: { before, after } }];
			return differencesIn(fields, before, after).map((each) => ({
				...each,
				path: pathOf(path, each.path),
				field: pathOf(list, each.field),
				part: { before, after }
			}));
		}),
		...former
			.filter(({ id }) => !kept.has(id))
			.map((before) => ({
				path: pathOfPart(list, before.id),
				field: list,
				before,
				after: undefined,
				part: { before, after: undefined }
			})),
		...(isMoved(former, latter)
			? [{ path: list, field: list, before: undefined, after: undefined }]
			: [])
	];
};

type Pairs = ReturnType<typeof byKey>;

const entriesDiffering = (list: string, former: Pairs, latter: Pairs): readonly Difference[] =>
	[...new Set([...latter.keys(), ...former.keys()])].flatMap((key) => {
		const [before, after] = [former.get(key), latter.get(key)];
		return before === after ? [] : [{ path: pathOfPart(list, key), field: list, before, after }];
	});

export const differencesIn = (
	fields: Fields,
	before: Values,
	after: Values
): readonly Difference[] =>
	Object.entries(fields).flatMap(([field, schema]) => {
		const [former, latter] = [before[field], after[field]];
		if (Equal.equals(former, latter)) return [];
		const parts = partsIn(schema);
		if (parts) return partsDiffering(field, fieldsOfPart(parts), partsOf(former), partsOf(latter));
		if (holdsEntries(schema))
			return entriesDiffering(field, byKey(pairsOf(former)), byKey(pairsOf(latter)));
		const texts = textsOf(schema);
		if (texts.length === 0) return [{ path: field, field, before: former, after: latter }];
		const [earlier, later] = [former, latter].map((value) => ({
			...blankOf(texts),
			...valuesIn(value)
		})) as [Values, Values];
		return texts.flatMap(({ code }) =>
			Equal.equals(earlier[code], later[code])
				? []
				: [{ path: pathOf(field, code), field, before: earlier[code], after: later[code] }]
		);
	});

export interface Touched {
	readonly field: string;
	readonly revision: number;
}

const REMEMBERED = 100;

const forgottenIn = (list: string, ids: readonly string[], touched: readonly Touched[]) => {
	const start = pathOf(list, '');
	const here = new Set(ids.map((id) => pathOfPart(list, id)));
	const partIn = (path: string) => pathOf(list, path.slice(start.length).split('.')[0] ?? '');
	const gone = touched
		.map(({ field }) => field)
		.filter((path) => path.startsWith(start) && !here.has(partIn(path)));
	const remembered = gone.filter((path) => path === partIn(path)).slice(-REMEMBERED);
	return gone.filter((path) => !remembered.includes(path));
};

const idsIn = (schema: Schema.Constraint, value: unknown) =>
	holdsEntries(schema) ? [...byKey(pairsOf(value)).keys()] : partsOf(value).map(({ id }) => id);

export const remembered = <T extends Touched>(
	fields: Fields,
	record: Values,
	touched: readonly T[]
): readonly T[] => {
	const forgotten = new Set(
		Object.entries(fields).flatMap(([field, schema]) =>
			holdsEntries(schema) || partsIn(schema)
				? forgottenIn(field, idsIn(schema, record[field]), touched)
				: []
		)
	);
	return forgotten.size === 0 ? touched : touched.filter(({ field }) => !forgotten.has(field));
};
