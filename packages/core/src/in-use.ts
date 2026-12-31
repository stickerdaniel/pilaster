import * as Equal from 'effect/Equal';
import { memoize } from 'effect/Function';
import * as Schema from 'effect/Schema';
import type { Unfit } from './check.ts';
import { labelOf } from './choice.ts';
import { emptyValueOf, fieldOf } from './field.ts';
import { languagesOf } from './languages.ts';
import { missingIn } from './missing.ts';
import { pathsOf } from './paths.ts';
import type { RecordSchema } from './record.ts';
import { useIn } from './use.ts';

type Values = Readonly<Record<string, unknown>>;

const followsIn = (record: RecordSchema, field: string) =>
	Object.keys(useIn(record).when[field]?.while ?? {});

const orderIn = memoize((record: RecordSchema): readonly string[] => {
	const seen = new Set<string>();
	const after = (field: string): readonly string[] => {
		if (seen.has(field)) return [];
		seen.add(field);
		return [...followsIn(record, field).flatMap(after), field];
	};
	const { when } = useIn(record);
	return Object.keys(when)
		.flatMap(after)
		.filter((field) => field in when);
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

const fieldAt = ({ fields }: RecordSchema, field: string) =>
	fieldOf(field, fields[field] ?? Schema.Never);

export const unusedIn = (record: RecordSchema, values: Values): ReadonlySet<string> => {
	const { when } = useIn(record);
	const unused = new Set<string>();
	for (const field of orderIn(record)) {
		const isUnused = Object.entries(when[field]?.while ?? {}).some(([deciding, among]) => {
			const value = unused.has(deciding) ? emptyAt(record, deciding) : values[deciding];
			return value !== undefined && !among.includes(value);
		});
		if (isUnused) unused.add(field);
	}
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

export const neededIn = (record: RecordSchema, values: Values): readonly string[] => {
	const { when } = useIn(record);
	const unused = unusedIn(record, values);
	const isDecided = (field: string): boolean =>
		followsIn(record, field).every(
			(deciding) => values[deciding] !== undefined && isDecided(deciding)
		);
	return Object.keys(when).filter(
		(field) => when[field]?.needed && !unused.has(field) && isDecided(field)
	);
};

export const statesInUse = (
	record: RecordSchema,
	field: string,
	values: Values
): readonly Values[] => {
	const { when } = useIn(record);
	const statesOf = (each: string, from: readonly Values[]): readonly Values[] =>
		Object.entries(when[each]?.while ?? {}).reduce(
			(states, [deciding, among]) =>
				statesOf(deciding, states).flatMap((state) =>
					among.map((value) => ({ ...state, [deciding]: value }))
				),
			from
		);
	return unusedIn(record, values).has(field)
		? statesOf(field, [values]).filter((state) => !unusedIn(record, state).has(field))
		: [values];
};

const passOf = (record: RecordSchema, values: Values, stored: Values | null) => {
	const unused = unusedIn(record, values);
	const before = stored ? unusedIn(record, stored) : new Set<string>();
	const finished: Record<string, unknown> = { ...values };
	const hasMoved = (field: string) =>
		stored === null ||
		followsIn(record, field).some(
			(deciding) =>
				!Equal.equals(finished[deciding], stored[deciding]) ||
				unused.has(deciding) !== before.has(deciding)
		);
	const isBlanked = (field: string) =>
		!Equal.equals(values[field], stored?.[field]) && isEmptyAt(record, field, values[field]);
	for (const field of orderIn(record))
		if ((unused.has(field) && hasMoved(field)) || isBlanked(field))
			finished[field] = emptyAt(record, field);
	return { unused, before, finished: finished as Values, hasMoved };
};

export const followedIn = (record: RecordSchema, values: Values, stored: Values | null) =>
	passOf(record, values, stored).finished;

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

export const conditionTextOf = (record: RecordSchema, field: string) =>
	Object.entries(useIn(record).when[field]?.while ?? {})
		.map(([deciding, among]) => {
			const { title, labels } = fieldAt(record, deciding);
			return `${title} is ${among.map((value) => wordFor(value, labels)).join(' or ')}`;
		})
		.join(' and ');

export const lossTextOf = (record: RecordSchema, field: string) =>
	`This would empty ${fieldAt(record, field).title}, and you may not change it.`;

export const useProblemsIn = (
	record: RecordSchema,
	values: Values,
	stored: Values | null,
	sent: readonly string[]
): readonly Unfit[] => {
	const { unused, before, hasMoved } = passOf(record, values, stored);
	return Object.entries(useIn(record).when).flatMap(([field, { needed }]) => {
		const [value, isSent] = [values[field], sent.includes(field)];
		if (value === undefined) return [];
		const isEmpty = isEmptyAt(record, field, value);
		const isKept = stored !== null && Equal.equals(value, stored[field]);
		const found = (text: string): readonly Unfit[] => [
			{
				at: pathsOf(field, record.fields[field]),
				text,
				reads: [...followsIn(record, field), field]
			}
		];
		if (unused.has(field)) {
			if (!isSent || isEmpty || (isKept && !hasMoved(field))) return [];
			return found(`Leave this empty. It is only used while ${conditionTextOf(record, field)}.`);
		}
		if (!needed || !isEmpty || (isKept && !before.has(field) && !isSent)) return [];
		return found(missingIn(fieldAt(record, field)));
	});
};
