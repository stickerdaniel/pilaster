import * as Equal from 'effect/Equal';
import * as Result from 'effect/Result';
import * as Schema from 'effect/Schema';
import * as SchemaAST from 'effect/SchemaAST';
import * as SchemaIssue from 'effect/SchemaIssue';
import { pathsAt } from './languages.ts';

type Filter = Extract<SchemaAST.Checks[number], { readonly _tag: 'Filter' }>;

export interface RecordChecks {
	readonly fields: Schema.Struct.Fields;
	readonly filters: readonly Filter[];
}

export const NO_CHECKS: RecordChecks = { fields: {}, filters: [] };

type Values = Readonly<Record<string, unknown>>;

interface Unfit {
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

export const readIssues = SchemaIssue.makeFormatterStandardSchemaV1({
	leafHook: (issue) => leafText(issue) ?? '',
	checkHook: ({ filter: { annotations }, issue }) =>
		textIn(annotations) ?? leafText(issue) ?? (issue._tag === 'InvalidValue' ? '' : undefined)
});

const NO_REASON = 'These values do not fit together.';

const filtersIn = (checks: ReadonlyArray<SchemaAST.Checks[number]>): readonly Filter[] =>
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
	mayThrow: boolean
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
		if (lacks || mayThrow) return undefined;
		throw failure;
	}
};

const problemsIn = ({ issue }: Schema.SchemaError, fields: Schema.Struct.Fields) => {
	const issues = readIssues(issue).issues.map(({ path = [], message }) => ({
		at: pathsAt(
			fields,
			path.map((step) => String(typeof step === 'object' ? step.key : step))
		),
		text: message || NO_REASON
	}));
	return [...new Set(issues.map(({ text }) => text))].map((text) => ({
		text,
		at: issues.flatMap((issue) => (issue.text === text ? issue.at : []))
	}));
};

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
		const asked = answerOf(filter, values, names, knows, isBroken);
		if (asked && Result.isSuccess(asked.answer)) continue;
		if (asked && Result.isFailure(asked.answer)) {
			const { reads, answer } = asked;
			const isOld =
				stored !== null && reads.every((field) => Equal.equals(values[field], stored[field]));
			if (!isOld) {
				found.push(...problemsIn(answer.failure, fields).map((each) => ({ ...each, reads })));
				if (filter.aborted) break;
			}
		}
		isBroken ||= filter.aborted;
	}
	return found;
};
