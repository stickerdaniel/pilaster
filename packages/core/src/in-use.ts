import * as Equal from 'effect/Equal';
import { memoize } from 'effect/Function';
import * as Schema from 'effect/Schema';
import type { Unfit } from './check.ts';
import { labelOf } from './choice.ts';
import { emptyValueOf, everyValueOf, fieldOf } from './field.ts';
import type { Kind } from './kind.ts';
import { languagesOf } from './languages.ts';
import { missingIn } from './missing.ts';
import { pathsOf } from './paths.ts';
import type { RecordSchema } from './record.ts';
import { isNeededInUse, unusedValueOf, useIn, type Condition } from './use.ts';

type Values = Readonly<Record<string, unknown>>;

export type CopyOf = (field: string, finished: Values) => unknown;

export const copiedFrom = (
	record: RecordSchema,
	field: string
): readonly [reference: string, other: string] | undefined => {
	const path = useIn(record).derives[field];
	if (path === undefined) return undefined;
	const [reference = '', other = ''] = path.split('.');
	return [reference, other];
};

const decidingIn = (record: RecordSchema, field: string) =>
	Object.keys(useIn(record).when[field]?.while ?? {});

const followsIn = (record: RecordSchema, field: string) => [
	...decidingIn(record, field),
	...(copiedFrom(record, field)?.slice(0, 1) ?? [])
];

const orderIn = memoize((record: RecordSchema): readonly string[] => {
	const seen = new Set<string>();
	const after = (field: string): readonly string[] => {
		if (seen.has(field)) return [];
		seen.add(field);
		return [...followsIn(record, field).flatMap(after), field];
	};
	const { when, derives } = useIn(record);
	return [...Object.keys(when), ...Object.keys(derives)]
		.flatMap(after)
		.filter((field) => field in when || field in derives);
});

const emptyAt = ({ fields }: RecordSchema, field: string) =>
	emptyValueOf(fields[field] ?? Schema.Never);

const isBlank = (value: unknown) => typeof value === 'string' && value.trim() === '';

export const isEmptyAt = (record: RecordSchema, field: string, value: unknown) => {
	const empty = emptyAt(record, field);
	if (Equal.equals(value, empty) || isBlank(value)) return true;
	const isByLanguage = languagesOf(record.fields[field] ?? Schema.Never) !== undefined;
	return isByLanguage && Object.values(value ?? {}).every(isBlank);
};

export const isUnusedValue = (record: RecordSchema, field: string, value: unknown) => {
	const unused = unusedValueOf(record, field);
	return isEmptyAt(record, field, unused)
		? isEmptyAt(record, field, value)
		: Equal.equals(value, unused);
};

const fieldAt = ({ fields }: RecordSchema, field: string) =>
	fieldOf(field, fields[field] ?? Schema.Never);

const isUnusedBeside = (
	record: RecordSchema,
	field: string,
	values: Values,
	unused: ReadonlySet<string>
) =>
	Object.entries(useIn(record).when[field]?.while ?? {}).some(([deciding, among]) => {
		const value = unused.has(deciding) ? unusedValueOf(record, deciding) : values[deciding];
		return value !== undefined && !among.includes(value);
	});

export const unusedIn = (record: RecordSchema, values: Values): ReadonlySet<string> => {
	const unused = new Set<string>();
	for (const field of orderIn(record))
		if (isUnusedBeside(record, field, values, unused)) unused.add(field);
	return unused;
};

export const withUnfilled = (
	record: RecordSchema,
	values: Values,
	inputs: readonly string[]
): Values => {
	const deciding = Object.values(useIn(record).when).flatMap((each) => Object.keys(each.while));
	const unfilled = deciding.filter(
		(field) => inputs.includes(field) && values[field] === undefined
	);
	return { ...values, ...Object.fromEntries(unfilled.map((field) => [field, null])) };
};

const decidedIn = (
	record: RecordSchema,
	values: Values,
	asks: (field: string, condition: Condition) => boolean
): readonly string[] => {
	const unused = unusedIn(record, values);
	const isDecided = (field: string): boolean =>
		followsIn(record, field).every(
			(deciding) => values[deciding] !== undefined && isDecided(deciding)
		);
	return Object.entries(useIn(record).when).flatMap(([field, condition]) =>
		asks(field, condition) && !unused.has(field) && isDecided(field) ? [field] : []
	);
};

export const neededIn = (record: RecordSchema, values: Values) =>
	decidedIn(record, values, (_, { needed }) => needed === true);

export const requiredIn = (record: RecordSchema, values: Values) =>
	decidedIn(record, values, (field, condition) =>
		isNeededInUse(record.fields[field] ?? Schema.Never, condition)
	);

export const statesInUse = (
	record: RecordSchema,
	field: string,
	values: Values
): readonly Values[] => {
	const { when } = useIn(record);
	const conditionsOf = (each: string) => Object.entries(when[each]?.while ?? {});
	const statesWith = (
		states: readonly Values[],
		deciding: string,
		fits: (value: unknown) => boolean
	): readonly Values[] => {
		const values = everyValueOf(record.fields[deciding])?.filter(fits) ?? [];
		const unused = unusedValueOf(record, deciding);
		return [
			...usedIn(states, deciding).flatMap((state) =>
				values.map((value) => ({ ...state, [deciding]: value }))
			),
			...(fits(unused) ? unusedStates(states, deciding) : []).map((state) => ({
				...state,
				[deciding]: unused
			}))
		];
	};
	const usedIn = (from: readonly Values[], each: string) =>
		conditionsOf(each).reduce(
			(states, [deciding, among]) => statesWith(states, deciding, (value) => among.includes(value)),
			from
		);
	const unusedStates = (from: readonly Values[], each: string) =>
		conditionsOf(each).flatMap(([deciding, among]) =>
			statesWith(from, deciding, (value) => !among.includes(value))
		);
	return unusedIn(record, values).has(field)
		? usedIn([values], field).filter((state) => !unusedIn(record, state).has(field))
		: [values];
};

export const passedIn = (
	record: RecordSchema,
	values: Values,
	stored: Values | null,
	copyOf?: CopyOf
) => {
	const { derives } = useIn(record);
	const unused = new Set<string>();
	const before = stored ? unusedIn(record, stored) : new Set<string>();
	const finished: Record<string, unknown> = { ...values };
	const hasMoved = (field: string) =>
		stored === null ||
		decidingIn(record, field).some(
			(deciding) =>
				!Equal.equals(finished[deciding], stored[deciding]) ||
				unused.has(deciding) !== before.has(deciding)
		);
	const isBlanked = (field: string) =>
		!Equal.equals(values[field], stored?.[field]) && isEmptyAt(record, field, values[field]);
	for (const field of orderIn(record)) {
		if (field in derives) {
			if (copyOf) finished[field] = copyOf(field, finished);
			continue;
		}
		if (isUnusedBeside(record, field, finished, unused)) unused.add(field);
		if (unused.has(field) && hasMoved(field)) finished[field] = unusedValueOf(record, field);
		else if (isBlanked(field)) finished[field] = emptyAt(record, field);
	}
	return { unused, before, finished: finished as Values, hasMoved };
};

export const leadingTo = (
	record: RecordSchema,
	field: string,
	among: readonly string[]
): readonly string[] => [
	...new Set(
		followsIn(record, field).flatMap((deciding) => [
			...(among.includes(deciding) ? [deciding] : []),
			...leadingTo(record, deciding, among)
		])
	)
];

const wordFor = (value: unknown, labels: Readonly<Record<string, string>>) => {
	if (value === null) return 'empty';
	return typeof value === 'boolean' ? (value ? 'Yes' : 'No') : labelOf({ labels }, String(value));
};

const SAID: readonly Kind[] = ['text', 'longText', 'number', 'url'];

export const unusedWordsOf = (record: RecordSchema, field: string): string | undefined => {
	const value = unusedValueOf(record, field);
	if (typeof value !== 'boolean' && isEmptyAt(record, field, value)) return undefined;
	const { kind, labels } = fieldAt(record, field);
	if (kind === 'choice' || kind === 'boolean') return wordFor(value, labels);
	const isPlain = typeof value !== 'object' && SAID.includes(kind);
	return isPlain ? String(value) : 'its fixed value';
};

export const conditionTextOf = (record: RecordSchema, field: string) =>
	Object.entries(useIn(record).when[field]?.while ?? {})
		.map(([deciding, among]) => {
			const { title, labels } = fieldAt(record, deciding);
			return `${title} is ${among.map((value) => wordFor(value, labels)).join(' or ')}`;
		})
		.join(' and ');

export const lossTextOf = (record: RecordSchema, field: string) => {
	const { title } = fieldAt(record, field);
	const words = unusedWordsOf(record, field);
	const change = words === undefined ? `empty ${title}` : `set ${title} to ${words}`;
	return `This would ${change}, and you may not change it.`;
};

export const useProblemsIn = (
	record: RecordSchema,
	values: Values,
	stored: Values | null,
	sent: readonly string[],
	copyOf?: CopyOf
): readonly Unfit[] => {
	const { unused, before, hasMoved } = passedIn(record, values, stored, copyOf);
	return Object.entries(useIn(record).when).flatMap(([field, { needed }]) => {
		const [value, isSent] = [values[field], sent.includes(field)];
		if (value === undefined && stored) return [];
		const isEmpty = value === undefined || isEmptyAt(record, field, value);
		const isKept = stored !== null && Equal.equals(value, stored[field]);
		const found = (text: string): readonly Unfit[] => [
			{
				at: pathsOf(field, record.fields[field]),
				text,
				reads: [...decidingIn(record, field), field]
			}
		];
		if (unused.has(field)) {
			if (!isSent || isUnusedValue(record, field, value) || (isKept && !hasMoved(field))) return [];
			const words = unusedWordsOf(record, field);
			const told = words === undefined ? 'Leave this empty' : `Leave this at ${words}`;
			return found(`${told}. It is only used while ${conditionTextOf(record, field)}.`);
		}
		if (value !== undefined && !needed) return [];
		if (!isEmpty || (isKept && !before.has(field) && !isSent)) return [];
		return found(missingIn(fieldAt(record, field)));
	});
};
