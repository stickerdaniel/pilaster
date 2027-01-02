import type * as Schema from 'effect/Schema';
import * as SchemaAST from 'effect/SchemaAST';
import * as SchemaIssue from 'effect/SchemaIssue';

export type Filter = Extract<SchemaAST.Checks[number], { readonly _tag: 'Filter' }>;

export interface RecordChecks {
	readonly fields: Schema.Struct.Fields;
	readonly filters: readonly Filter[];
}

export const NO_CHECKS: RecordChecks = { fields: {}, filters: [] };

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
