import * as Result from 'effect/Result';
import * as Schema from 'effect/Schema';
import type * as SchemaAST from 'effect/SchemaAST';
import * as SchemaIssue from 'effect/SchemaIssue';

export type Check = SchemaAST.Checks[number];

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

const answerOf = (check: Check, values: Values, knows: (field: string) => boolean) => {
	const reads = new Set<string>();
	let lacks = false;
	const note = (...names: ReadonlyArray<string | symbol>) => {
		for (const name of names) {
			if (typeof name !== 'string') continue;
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
		ownKeys: (from) => {
			const names = Reflect.ownKeys(from);
			note(...names);
			return names;
		}
	});
	try {
		const asked = Schema.decodeUnknownResult(Schema.Unknown.check(check));
		return { reads, answer: asked(watched, { errors: 'all' }) };
	} catch (failure) {
		if (lacks) return undefined;
		throw failure;
	}
};

export const unfitIn = (
	checks: readonly Check[],
	values: Values,
	stored: Values | null = null,
	knows: (field: string) => boolean = () => true
): readonly Unfit[] =>
	checks.flatMap((check) => {
		const asked = answerOf(check, values, knows);
		if (!asked || Result.isSuccess(asked.answer)) return [];
		const reads = [...asked.reads];
		if (stored && reads.every((field) => values[field] === stored[field])) return [];
		const issues = readIssues(asked.answer.failure.issue).issues.map(({ path = [], message }) => ({
			at: path.slice(0, 1).map((step) => String(typeof step === 'object' ? step.key : step)),
			text: message || NO_REASON
		}));
		return [...new Set(issues.map(({ text }) => text))].map((text) => ({
			text,
			at: issues.flatMap((issue) => (issue.text === text ? issue.at : [])),
			reads
		}));
	});
