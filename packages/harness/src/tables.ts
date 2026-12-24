import { textOf, type Case, type Explanation } from './case.ts';
import type { CaseResult, Judged, Run } from './compare.ts';

type Tone = 'opens' | 'closes' | 'plain';

interface Badge {
	readonly text: string;
	readonly tone: Tone;
}

type Cell = string | readonly Badge[];

export interface Table {
	readonly title: string;
	readonly about: string;
	readonly columns: readonly string[];
	readonly rows: ReadonlyArray<readonly Cell[]>;
}

const counted = (count: number, one: string, other = `${one}s`) =>
	`${count} ${count === 1 ? one : other}`;

const CASE = ['Resource', 'Person', 'Operation', 'State'];

const operationOf = ({ operation, name, sent, inputs }: Case) => {
	const typed = Object.entries(inputs).map(([id, value]) => `${id} ${textOf(value)}`);
	const base =
		name === null
			? ({ list: 'List', detail: 'Page' }[operation as string] ?? operation)
			: operation === 'lens'
				? `Lens ${name}`
				: `${name}, ${sent ? 'sent' : 'opened'}`;
	return typed.length > 0 ? `${base} with ${typed.join(', ')}` : base;
};

const instantOf = ({ clock }: Pick<Case, 'clock'>) => {
	const at = new Date(clock);
	const precision: Intl.DateTimeFormatOptions = {
		...(at.getTime() % 60_000 !== 0 && { second: '2-digit' }),
		...(at.getTime() % 1000 !== 0 && { fractionalSecondDigits: 3 })
	};
	return new Intl.DateTimeFormat('en-US', {
		year: 'numeric',
		month: 'short',
		day: 'numeric',
		hour: 'numeric',
		minute: '2-digit',
		...precision,
		timeZone: 'UTC',
		timeZoneName: 'short'
	})
		.format(at)
		.replaceAll('\u202f', ' ');
};

const badgesOf = ({ effects, breaches }: Judged): readonly Badge[] => {
	const badges: Badge[] = [];
	if (breaches.new === 'beyond') badges.push({ text: 'Beyond the right', tone: 'opens' });
	if (breaches.new === 'below') badges.push({ text: 'Below the right', tone: 'closes' });
	if (effects.includes('opens')) badges.push({ text: 'Opens', tone: 'opens' });
	if (effects.includes('closes')) badges.push({ text: 'Closes', tone: 'closes' });
	if (effects.includes('unknown')) badges.push({ text: 'Unknown', tone: 'closes' });
	return badges.length > 0 ? badges : [{ text: 'Changes', tone: 'plain' }];
};

const weightOf = ({ effects, breaches }: Judged) => {
	if (breaches.new === 'beyond') return 0;
	if (effects.includes('opens')) return 1;
	return effects.length > 0 || breaches.new ? 2 : 3;
};

const casesOf = ({ cases }: Explanation) =>
	Object.entries(cases)
		.map(([key, value]) =>
			key === 'clock' ? `clock ${instantOf({ clock: String(value) })}` : `${key} ${textOf(value)}`
		)
		.join(', ') || 'every case';

export const tablesOf = ({ results, unread, stale }: Run): readonly Table[] => {
	const clocks = new Set(results.map((result) => instantOf(result.case)));
	const caseCells = ({ case: asked }: CaseResult) => [
		asked.resource,
		asked.person,
		clocks.size > 1 ? `${operationOf(asked)}, at ${instantOf(asked)}` : operationOf(asked),
		asked.state ?? '-'
	];
	const differences = results.flatMap((result) =>
		result.differences.map((difference) => ({ result, difference }))
	);
	const differenceTable = (title: string, about: string, isOpen: boolean): Table => {
		const shown = differences
			.filter(({ difference }) => difference.open === isOpen)
			.toSorted((a, b) => weightOf(a.difference) - weightOf(b.difference));
		const extra = [
			{
				column: 'Written right',
				cell: ({ right }: Judged) => right ?? '-',
				used: shown.some(({ difference }) => difference.right !== null)
			},
			{
				column: 'Cause',
				cell: ({ causes }: Judged) => causes.join(' ') || '-',
				used: shown.some(({ difference }) => difference.causes.length > 0)
			}
		].filter(({ used }) => used);
		return {
			title,
			about,
			columns: [
				'Effect',
				...CASE,
				'Place',
				'Old admin',
				'New admin',
				...extra.map(({ column }) => column)
			],
			rows: shown.map(({ result, difference }) => [
				badgesOf(difference),
				...caseCells(result),
				difference.place,
				difference.old,
				difference.new,
				...extra.map(({ cell }) => cell(difference))
			])
		};
	};
	return [
		differenceTable(
			'Open differences',
			'Opens: a person sees or may do more than before. Closes: less. Unknown: a list is cut short. Nobody has explained these, or the new admin breaks the written right.',
			true
		),
		{
			title: 'Cases not compared',
			about:
				'A description is missing, stands there twice or does not fit. Whatever differs there is unknown.',
			columns: [...CASE, 'Problem'],
			rows: results
				.filter(({ compared }) => !compared)
				.map((result) => [...caseCells(result), result.problems.join('\n')])
		},
		{
			title: 'Entries that cannot be read',
			about: 'These name no readable case, so they belong to none of the cases above.',
			columns: ['Entry', 'Found', 'Problem'],
			rows: unread.map(({ entry, found, problems }) => [entry, found, problems.join('\n')])
		},
		{
			title: 'Explanations without a difference',
			about:
				'No difference has this place and these two values any more. Remove the explanation or correct it.',
			columns: ['Cause', 'Cases', 'Place', 'Old admin', 'New admin'],
			rows: stale.map((explanation) => [
				explanation.cause,
				casesOf(explanation),
				explanation.place,
				explanation.old,
				explanation.new
			])
		},
		differenceTable(
			'Intended differences',
			'Somebody has explained each of these, and none breaks the written right.',
			false
		)
	].filter(({ rows }) => rows.length > 0);
};

export const headlineOf = ({ clean, counts }: Run) => {
	if (counts.cases === 0) return 'No case was compared.';
	const intended = counted(counts.intended, 'intended difference');
	if (clean)
		return counts.intended > 0
			? `Both admins show the same in every case, apart from ${intended}.`
			: 'Both admins show the same in every case.';
	const faults = [
		[counts.open, 'open difference'],
		[counts.notCompared, 'case not compared', 'cases not compared'],
		[counts.unread, 'unreadable entry', 'unreadable entries'],
		[counts.stale, 'explanation without a difference', 'explanations without a difference']
	] as const;
	return `${faults
		.filter(([count]) => count > 0)
		.map(([count, one, other]) => counted(count, one, other))
		.join(', ')}.`;
};

export const countsIn = ({ counts, results }: Run) => {
	const [clock, ...others] = new Set(results.map((result) => instantOf(result.case)));
	return {
		main: [
			{ title: 'Open differences', count: counts.open, tone: 'plain' },
			{ title: 'Open something', count: counts.opens, tone: 'opens' },
			{ title: 'Close something', count: counts.closes, tone: 'closes' },
			{ title: 'Beyond the written right', count: counts.beyond, tone: 'opens' },
			{ title: 'Not compared', count: counts.notCompared, tone: 'closes' },
			{ title: 'Intended', count: counts.intended, tone: 'plain' }
		] as const,
		coverage: [
			counted(counts.cases, 'case'),
			`${counts.same} the same, ${counts.refused} of them refused on both sides`,
			`${counts.withRight} with a written right`,
			...(clock && others.length === 0 ? [`Clock set to ${clock}`] : [])
		]
	};
};
