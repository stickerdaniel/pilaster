import * as Result from 'effect/Result';
import * as Schema from 'effect/Schema';
import * as SchemaIssue from 'effect/SchemaIssue';
import type { Description } from '#repo/core/internal';
import { Case, covers, Described, Explanation, keyOf, Listed, textOf, type Right } from './case.ts';
import { differencesBetween, type Difference, type Side } from './differences.ts';

type Source = Side | 'cases';

export interface Collected {
	readonly old: readonly unknown[];
	readonly new: readonly unknown[];
	readonly cases?: readonly unknown[];
	readonly explanations?: readonly unknown[];
}

export interface Judged extends Difference {
	readonly causes: readonly string[];
	readonly open: boolean;
}

export interface CaseResult {
	readonly case: Case;
	readonly right: Right | null;
	readonly compared: boolean;
	readonly refused: boolean;
	readonly problems: readonly string[];
	readonly differences: readonly Judged[];
}

interface Unread {
	readonly entry: string;
	readonly found: string;
	readonly problems: readonly string[];
}

interface Counts {
	readonly cases: number;
	readonly same: number;
	readonly refused: number;
	readonly withRight: number;
	readonly notCompared: number;
	readonly open: number;
	readonly opens: number;
	readonly closes: number;
	readonly beyond: number;
	readonly unknown: number;
	readonly intended: number;
	readonly stale: number;
	readonly unread: number;
}

export interface Run {
	readonly clean: boolean;
	readonly counts: Counts;
	readonly results: readonly CaseResult[];
	readonly unread: readonly Unread[];
	readonly stale: readonly Explanation[];
}

const SOURCES: Readonly<Record<Source | 'explanations', string>> = {
	old: 'the old admin',
	new: 'the new admin',
	cases: 'the list of cases',
	explanations: 'the explanations'
};

const issuesOf = SchemaIssue.makeFormatterStandardSchemaV1();

const read = <S extends Schema.Codec<unknown, unknown>>(
	schema: S,
	value: unknown,
	at: string
): Result.Result<S['Type'], readonly string[]> =>
	Result.mapError(
		Schema.decodeUnknownResult(schema)(value, { errors: 'all', onExcessProperty: 'error' }),
		({ issue }) =>
			issuesOf(issue).issues.map(({ path = [], message }) => {
				const place = [at, ...path.map(String)].filter(Boolean).join('.');
				return `${place || 'entry'}: ${message.replace(/\s+/g, ' ')}`;
			})
	);

const partOf = (entry: unknown, part: string) =>
	typeof entry === 'object' && entry !== null && part in entry
		? (entry as Readonly<Record<string, unknown>>)[part]
		: undefined;

const misplaced = (asked: Case, { _tag, ...described }: Description) => {
	const placeOf = ({ resource, operation, name }: Pick<Case, 'resource' | 'operation' | 'name'>) =>
		[resource, operation, name].filter((part) => part !== null).join(' ');
	if (placeOf(asked) !== placeOf(described))
		return [`description: says ${placeOf(described)}, the case says ${placeOf(asked)}`];
	const isList = asked.operation === 'list' || asked.operation === 'lens';
	if (isList && asked.state === null && 'records' in described && described.records === null)
		return ['description.records: a list without a state names the records it holds'];
	if (_tag === 'Refused' || (_tag === 'Answered') === asked.sent) return [];
	return [
		asked.sent
			? 'description: shows a screen, the case was sent'
			: 'description: answers a command, the case was not sent'
	];
};

interface Found<Value> {
	readonly asked: Case;
	readonly values: ReadonlyArray<Result.Result<Value, readonly string[]>>;
}

const compareOne = (
	asked: Case,
	found: Readonly<Record<Side, Found<Description> | undefined>>,
	rights: Found<Right | null> | undefined,
	explanations: readonly Explanation[],
	used: Set<Explanation>
): CaseResult => {
	const problems: string[] = [];
	const only = <Value>(source: Source, one: Found<Value> | undefined) => {
		const [first, ...others] = one?.values ?? [];
		if (others.length > 0)
			problems.push(`${SOURCES[source]} has this case ${others.length + 1} times`);
		else if (!first) problems.push(`${SOURCES[source]} lacks this case`);
		else if (Result.isFailure(first))
			problems.push(...first.failure.map((problem) => `${SOURCES[source]}, ${problem}`));
		else return first.success;
		return undefined;
	};
	const [old, now] = [only('old', found.old), only('new', found.new)];
	const right = rights ? only('cases', rights) : null;
	const differences =
		old && now && right !== undefined
			? differencesBetween(old, now, right ?? undefined)
			: undefined;
	return {
		case: asked,
		right: right ?? null,
		compared: differences !== undefined,
		refused: old?._tag === 'Refused' && now?._tag === 'Refused',
		problems,
		differences: (differences ?? []).map((difference) => {
			const matching = explanations.filter(
				(explanation) =>
					explanation.place === difference.place &&
					explanation.old === difference.old &&
					explanation.new === difference.new &&
					covers(explanation, asked)
			);
			for (const explanation of matching) used.add(explanation);
			return {
				...difference,
				causes: matching.map(({ cause }) => cause),
				open: matching.length === 0 || difference.breaches.new !== undefined
			};
		})
	};
};

const countsOf = ({
	results,
	unread,
	stale
}: Pick<Run, 'results' | 'unread' | 'stale'>): Counts => {
	const same = results.filter(({ compared, differences }) => compared && differences.length === 0);
	const differences = results.flatMap(({ differences }) => differences);
	const open = differences.filter(({ open }) => open);
	return {
		cases: results.length,
		same: same.length,
		refused: same.filter(({ refused }) => refused).length,
		withRight: results.filter(({ right }) => right).length,
		notCompared: results.filter(({ compared }) => !compared).length,
		open: open.length,
		opens: open.filter(({ effects }) => effects.includes('opens')).length,
		closes: open.filter(({ effects }) => effects.includes('closes')).length,
		beyond: open.filter(({ breaches }) => breaches.new === 'beyond').length,
		unknown: open.filter(({ effects }) => effects.includes('unknown')).length,
		intended: differences.length - open.length,
		stale: stale.length,
		unread: unread.length
	};
};

const placed = ({ resource, operation, name, sent, person, state }: Case) =>
	textOf([resource, operation, name, sent, person, state]);

export const compare = (collected: Collected): Run => {
	const unread: Unread[] = [];
	const unreadIn =
		(source: keyof typeof SOURCES, index: number, entry: unknown) =>
		(problems: readonly string[]) => {
			unread.push({
				entry: `entry ${index + 1} of ${SOURCES[source]}`,
				found: textOf(partOf(entry, 'case') ?? entry),
				problems
			});
		};

	const gather = <Value>(
		source: Source,
		entries: readonly unknown[],
		valueOf: (entry: unknown, asked: Case) => Result.Result<Value, readonly string[]>
	) => {
		const found = new Map<string, Found<Value>>();
		entries.forEach((entry, index) =>
			Result.match(read(Case, partOf(entry, 'case'), 'case'), {
				onFailure: unreadIn(source, index, entry),
				onSuccess: (asked) => {
					const key = keyOf(asked);
					const values = [...(found.get(key)?.values ?? []), valueOf(entry, asked)];
					found.set(key, { asked, values });
				}
			})
		);
		return found;
	};

	const descriptionIn = (entry: unknown, asked: Case) =>
		Result.flatMap(read(Described, entry, ''), ({ description }) => {
			const wrong = misplaced(asked, description);
			return wrong.length > 0 ? Result.fail(wrong) : Result.succeed(description);
		});

	const old = gather('old', collected.old, descriptionIn);
	const now = gather('new', collected.new, descriptionIn);
	const cases = gather('cases', collected.cases ?? [], (entry) =>
		Result.map(read(Listed, entry, ''), ({ right = null }) => right)
	);
	const explanations = (collected.explanations ?? []).flatMap((entry, index) =>
		Result.match(read(Explanation, entry, ''), {
			onFailure: (problems) => {
				unreadIn('explanations', index, entry)(problems);
				return [];
			},
			onSuccess: (explanation) => [explanation]
		})
	);

	const used = new Set<Explanation>();
	const results = [...new Map<string, Found<unknown>>([...old, ...now, ...cases])]
		.map(([key, { asked }]) =>
			compareOne(
				asked,
				{ old: old.get(key), new: now.get(key) },
				cases.get(key),
				explanations,
				used
			)
		)
		.toSorted((a, b) => (placed(a.case) < placed(b.case) ? -1 : 1));
	const stale = explanations.filter((explanation) => !used.has(explanation));
	const counts = countsOf({ results, unread, stale });
	const faults = [counts.open, counts.notCompared, counts.unread, counts.stale];
	return {
		clean: counts.cases > 0 && faults.every((count) => count === 0),
		counts,
		results,
		unread,
		stale
	};
};
