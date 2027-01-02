import * as Equal from 'effect/Equal';
import * as Result from 'effect/Result';
import * as Schema from 'effect/Schema';
import * as SchemaAST from 'effect/SchemaAST';
import * as SchemaIssue from 'effect/SchemaIssue';
import { valuesIn } from './languages.ts';
import { linesOf } from './lines.ts';
import { pathOf, pathOfPart, pathsAt } from './paths.ts';
import { byId, partsIn, partsOf } from './part-list.ts';
import { withArticle } from './words.ts';

type Filter = Extract<SchemaAST.Checks[number], { readonly _tag: 'Filter' }>;

export interface RecordChecks {
	readonly fields: Schema.Struct.Fields;
	readonly filters: readonly Filter[];
}

export const NO_CHECKS: RecordChecks = { fields: {}, filters: [] };

type Values = Readonly<Record<string, unknown>>;

export interface Unfit {
	readonly at: readonly string[];
	readonly text: string;
	readonly reads: readonly string[];
}

const textIn = (annotations: Schema.Annotations.Annotations | undefined) => {
	const { message, expected } = annotations ?? {};
	if (typeof message === 'string') return message;
	if (typeof expected !== 'string') return undefined;
	return `Enter ${expected === 'an integer' ? 'a whole number' : expected}.`;
};

const leafText = (issue: SchemaIssue.Issue) =>
	issue._tag === 'InvalidValue' ? textIn(issue.annotations) : undefined;

const readAll = SchemaIssue.makeFormatterStandardSchemaV1({
	leafHook: (issue) => leafText(issue) ?? '',
	checkHook: ({ filter: { annotations }, issue }) =>
		textIn(annotations) ?? leafText(issue) ?? (issue._tag === 'InvalidValue' ? '' : undefined)
});

const kindTextsIn = (issue: SchemaIssue.Issue): readonly string[] => {
	if ('issue' in issue) return kindTextsIn(issue.issue);
	if ('issues' in issue && issue.issues.length > 0) return issue.issues.flatMap(kindTextsIn);
	if (issue._tag !== 'AnyOf' || issue.ast.annotations?.['message']) return [];
	return readAll(issue).issues.map(({ message }) => message);
};

export const readIssues = (issue: SchemaIssue.Issue) => {
	const kindTexts = kindTextsIn(issue);
	const issues = readAll(issue).issues.map(({ path, message }) => ({
		path,
		message: kindTexts.includes(message) ? '' : message
	}));
	return { issues };
};

const NO_FIT = 'This value does not fit the field.';

export const refusalsOf = (schema: Schema.Constraint, value: unknown): readonly string[] => {
	const read = Schema.decodeUnknownResult(Schema.toType(schema) as Schema.Codec<unknown>)(value, {
		errors: 'all'
	});
	if (Result.isSuccess(read)) return [];
	const messages = readIssues(read.failure.issue).issues.map(({ message }) => message || NO_FIT);
	return [...new Set(messages)];
};

export const isRefused = (schema: Schema.Constraint | undefined, value: unknown) =>
	schema !== undefined &&
	Result.isFailure(
		Schema.decodeUnknownResult(Schema.toType(schema) as Schema.Codec<unknown>)(value)
	);

const NO_REASON = 'These values do not fit together.';

export const filtersIn = (checks: ReadonlyArray<SchemaAST.Checks[number]>): readonly Filter[] =>
	checks.flatMap((check) => (check._tag === 'FilterGroup' ? filtersIn(check.checks) : [check]));

const checksIn = (ast: SchemaAST.AST): readonly Filter[] => [
	...filtersIn(ast.checks ?? []),
	...(SchemaAST.isDeclaration(ast) ? ast.typeParameters.flatMap(checksIn) : [])
];

interface Checked {
	readonly ast: SchemaAST.AST;
	readonly fields: Schema.Struct.Fields;
}

export const checksOf = ({ ast, fields }: Checked): RecordChecks => ({
	fields,
	filters: checksIn(ast)
});

const answerOf = (
	filter: Filter,
	values: Values,
	fields: readonly string[],
	knows: (field: string) => boolean,
	mayThrow: (reads: ReadonlySet<string>) => boolean
) => {
	const reads = new Set<string>();
	let lacks = false;
	const note = (...names: ReadonlyArray<string | symbol>) => {
		for (const name of names) {
			if (typeof name !== 'string' || !fields.includes(name)) continue;
			reads.add(name);
			lacks ||= !knows(name);
		}
		if (lacks) throw new Error('The check reads a value that is not known');
	};
	const watched = new Proxy(values, {
		get: (from, name) => {
			note(name);
			return Reflect.get(from, name);
		},
		has: (from, name) => {
			note(name);
			return Reflect.has(from, name);
		},
		getOwnPropertyDescriptor: (from, name) => {
			note(name);
			return Reflect.getOwnPropertyDescriptor(from, name);
		},
		ownKeys: (from) => {
			note(...fields);
			return Reflect.ownKeys(from);
		}
	});
	try {
		const asked = Schema.decodeUnknownResult(Schema.Unknown.check(filter));
		const answer = asked(watched, { errors: 'all' });
		return lacks ? undefined : { reads: [...reads], answer };
	} catch (failure) {
		if (lacks || mayThrow(reads)) return undefined;
		throw failure;
	}
};

const problemsIn = (
	{ issue }: Schema.SchemaError,
	fields: Schema.Struct.Fields,
	values: Values
) => {
	const issues = readIssues(issue).issues.map(({ path = [], message }) => ({
		at: pathsAt(
			fields,
			path.map((step) => String(typeof step === 'object' ? step.key : step)),
			values
		),
		text: message || NO_REASON
	}));
	return [...new Set(issues.map(({ text }) => text))].map((text) => ({
		text,
		at: issues.flatMap((issue) => (issue.text === text ? issue.at : []))
	}));
};

export const missingText = (name: string, kind?: string) =>
	kind === 'country'
		? 'Choose a country.'
		: kind === 'file'
			? 'Choose a file.'
			: `Enter ${withArticle(name)}.`;

const unfitLines = (
	fields: Schema.Struct.Fields,
	record: Values,
	stored: Values | null
): readonly Unfit[] =>
	Object.entries(fields).flatMap(([field, schema]) => {
		const [lines, value] = [linesOf(schema), record[field]];
		if (!lines || !value || Equal.equals(value, stored?.[field])) return [];
		const texts = valuesIn(value);
		return lines.flatMap(({ code, name, needed }) => {
			const at = [pathOf(field, code)];
			return needed && String(texts[code] ?? '').trim() === ''
				? [{ at, text: missingText(name.toLowerCase(), code), reads: at }]
				: [];
		});
	});

const unfitParts = (
	fields: Schema.Struct.Fields,
	record: Values,
	stored: Values | null
): readonly Unfit[] =>
	Object.entries(fields).flatMap(([list, schema]) => {
		const setup = partsIn(schema);
		const checks = setup && { ...checksOf(setup.checked), fields: setup.part.fields };
		if (!checks) return [];
		const held = byId(partsOf(stored?.[list]));
		return partsOf(record[list]).flatMap((part) => {
			const own = pathOfPart(list, part.id);
			const within = (field: string) => pathOf(own, field);
			return unfitIn(checks, part, held.get(part.id) ?? null).map(({ at, text, reads }) => ({
				at: at.length === 0 ? [own] : at.map(within),
				text,
				reads: reads.map(within)
			}));
		});
	});

export const unfitIn = (
	{ fields, filters }: RecordChecks,
	record: Values,
	stored: Values | null = null,
	knows: (field: string) => boolean = () => true
): readonly Unfit[] => {
	const names = Object.keys(fields);
	const values = Object.fromEntries(
		names.flatMap((field) => (field in record ? [[field, record[field]]] : []))
	);
	const found: Unfit[] = [];
	let isBroken = false;
	for (const filter of filters) {
		const mayThrow = (reads: ReadonlySet<string>) =>
			isBroken || [...reads].some((field) => isRefused(fields[field], values[field]));
		const asked = answerOf(filter, values, names, knows, mayThrow);
		if (asked && Result.isSuccess(asked.answer)) continue;
		if (asked && Result.isFailure(asked.answer)) {
			const { reads, answer } = asked;
			const isOld =
				stored !== null && reads.every((field) => Equal.equals(values[field], stored[field]));
			if (!isOld) {
				found.push(
					...problemsIn(answer.failure, fields, values).map((each) => ({ ...each, reads }))
				);
				if (filter.aborted) break;
			}
		}
		isBroken ||= filter.aborted;
	}
	return [...found, ...unfitLines(fields, record, stored), ...unfitParts(fields, record, stored)];
};
