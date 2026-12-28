import * as Equal from 'effect/Equal';
import type * as Schema from 'effect/Schema';
import { textsOf, valuesIn } from './languages.ts';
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

export const pathOf = (field: string, step: string) => `${field}.${step}`;

export const pathOfPart = (list: string, id: string) =>
	pathOf(
		list,
		id.replace(/[%.]/g, (mark) => MARKS[mark] ?? mark)
	);

export const pathsOf = (field: string, schema: Schema.Constraint | undefined) => {
	const texts = textsOf(schema);
	return texts.length === 0 ? [field] : texts.map(({ code }) => pathOf(field, code));
};

export const pathsAt = (
	fields: Fields,
	[field = '', ...within]: readonly string[],
	values: Values = {}
): readonly string[] => {
	if (!Object.hasOwn(fields, field)) return [];
	const paths = pathsOf(field, fields[field]);
	const [step = '', ...others] = within;
	const parts = partsIn(fields[field]);
	const part = parts && partsOf(values[field])[Number(step || Number.NaN)];
	if (!part) {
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
		const found = valuesIn(value);
		const texts = textsOf(fields[field]);
		if (texts.length > 0)
			return texts.flatMap(({ code }) =>
				code in found ? [[pathOf(field, code), found[code]] as const] : []
			);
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
			const isWhole = textsOf(fields[field]).length === 0;
			return [field, isWhole ? value : { ...valuesIn(stored[field]), ...valuesIn(value) }];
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
		if (textsOf(schema).length === 0)
			return [{ path: field, field, before: former, after: latter }];
		const [earlier, later] = [valuesIn(former), valuesIn(latter)];
		return textsOf(schema).flatMap(({ code }) =>
			Equal.equals(earlier[code], later[code])
				? []
				: [{ path: pathOf(field, code), field, before: earlier[code], after: later[code] }]
		);
	});

interface Claim {
	readonly path: string;
	readonly isWhole?: boolean;
	readonly isGone?: boolean;
}

const claimsOn = (
	list: string,
	fields: Fields,
	stored: readonly Part[],
	value: unknown
): readonly Claim[] => {
	if (!isPartsChange(value)) return [];
	const held = byId(stored);
	const whole = (id: string): Claim => ({ path: pathOfPart(list, id), isWhole: true });
	return [
		...Object.entries(value.changed).flatMap(([id, changed]): readonly Claim[] => {
			const path = pathOfPart(list, id);
			const part = held.get(id);
			if (!part) return [{ path, isGone: true }];
			const wanted = { ...part, ...mergedInto(fields, part, changed) };
			const paths = differencesIn(fields, part, wanted).map((each) => pathOf(path, each.path));
			return paths.length === 0 ? [] : [path, ...paths].map((path) => ({ path }));
		}),
		...value.added.flatMap((part) => {
			const former = held.get(part.id);
			return former && differencesIn(fields, former, part).length > 0 ? [whole(part.id)] : [];
		}),
		...value.removed.flatMap((id) => (held.has(id) ? [whole(id)] : []))
	];
};

export interface Touched {
	readonly field: string;
	readonly revision: number;
}

export const touchedMeanwhile = <T extends Touched>(
	fields: Fields,
	{
		stored,
		edited,
		changes,
		touched,
		since
	}: {
		readonly stored: Values;
		readonly edited: Values;
		readonly changes: Values;
		readonly touched: readonly T[];
		readonly since: number;
	}
): ReadonlyArray<T | { readonly field: string }> => {
	const claims = [
		...differencesIn(fields, stored, edited)
			.filter(({ part }) => !part)
			.map(({ path }): Claim => ({ path })),
		...Object.entries(fields).flatMap(([field, schema]) => {
			const parts = partsIn(schema);
			return parts
				? claimsOn(field, fieldsOfPart(parts), partsOf(stored[field]), changes[field])
				: [];
		})
	];
	const found = touched.filter(
		({ field, revision }) =>
			revision > since &&
			claims.some(
				({ path, isWhole }) => field === path || (isWhole && field.startsWith(pathOf(path, '')))
			)
	);
	const gone = claims.flatMap(({ path, isGone }) =>
		isGone && !found.some(({ field }) => field === path) ? [{ field: path }] : []
	);
	return [...found, ...gone];
};

const REMEMBERED = 100;

const forgottenIn = (list: string, parts: readonly Part[], touched: readonly Touched[]) => {
	const start = pathOf(list, '');
	const here = new Set(parts.map(({ id }) => pathOfPart(list, id)));
	const partIn = (path: string) => pathOf(list, path.slice(start.length).split('.')[0] ?? '');
	const gone = touched
		.map(({ field }) => field)
		.filter((path) => path.startsWith(start) && !here.has(partIn(path)));
	const remembered = gone.filter((path) => path === partIn(path)).slice(-REMEMBERED);
	return gone.filter((path) => !remembered.includes(path));
};

export const remembered = <T extends Touched>(
	fields: Fields,
	record: Values,
	touched: readonly T[]
): readonly T[] => {
	const forgotten = new Set(
		Object.entries(fields).flatMap(([field, schema]) =>
			partsIn(schema) ? forgottenIn(field, partsOf(record[field]), touched) : []
		)
	);
	return forgotten.size === 0 ? touched : touched.filter(({ field }) => !forgotten.has(field));
};
