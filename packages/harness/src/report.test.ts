import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { compare } from './compare.ts';
import { htmlReport } from './html.ts';
import { terminalReport } from './terminal.ts';
import { action, caseOf, described, field, refused, screen } from './testing/desk.ts';

const HOSTILE = '<img src=x onerror=alert(1)>';

const run = compare({
	old: [
		described(screen(), { state: 'open' }),
		described(screen({ fields: [field('fee')] }), { person: 'Guest' }),
		described(refused(), { person: 'Nobody' }),
		described(screen(), { person: 'Alone' }),
		{ case: null }
	],
	new: [
		described(screen({ actions: [action('Lend')] }), { state: 'open' }),
		described(screen({ fields: [field('fee', { title: HOSTILE })] }), { person: 'Guest' }),
		described(refused(), { person: 'Nobody' })
	],
	explanations: [
		{
			cause: 'The fee has a new name.',
			cases: {},
			place: 'field fee, title',
			old: 'fee',
			new: HOSTILE
		},
		{ cause: 'Nobody closes loans.', cases: {}, place: 'action Close', old: 'runs', new: 'absent' }
	]
});

const partsOf = (report: string) =>
	[
		'1 open difference, 1 case not compared, 1 unreadable entry, 1 explanation without a difference.',
		'Open differences',
		'action Lend',
		'Cases not compared',
		'the new admin lacks this case',
		'Entries that cannot be read',
		'entry 5 of the old admin',
		'Explanations without a difference',
		'Nobody closes loans.',
		'Intended differences',
		'The fee has a new name.'
	].map((part) => report.lastIndexOf(part));

test('both reports say everything a run has found, counts first and open differences on top', () => {
	for (const report of [terminalReport(run), htmlReport(run)]) {
		const places = partsOf(report);
		expect(places).not.toContain(-1);
		expect(places).toEqual(places.toSorted((a, b) => a - b));
	}
});

test('a line in the terminal names effect, case, place and both values', () => {
	const line = terminalReport(run)
		.split('\n')
		.find((text) => text.includes('action Lend'));
	expect(line?.split(/\s{2,}/)).toEqual([
		'Opens',
		'Loans',
		'Clerk',
		'List',
		'open',
		'action Lend',
		'absent',
		'runs'
	]);
});

test('a long value stays whole in the terminal, and no value can steer it', () => {
	const names = Array.from({ length: 40 }, (_, index) => `item-${index}`);
	const report = terminalReport(
		compare({
			old: [described(screen({ fields: [field('item')] }))],
			new: [described(screen({ fields: [field('item', { choices: [...names, '\u001b[2J'] })] }))]
		})
	);
	for (const name of names) expect(report).toMatch(new RegExp(`${name}(,|$)`, 'm'));
	expect(report).not.toContain('\u001b');
});

test('the page runs no script, asks for nothing and shows a value as text', () => {
	const page = htmlReport(run);
	expect(page).toContain('&lt;img src=x onerror=alert(1)&gt;');
	expect(page).not.toMatch(/<(script|img|link|iframe)/);
	expect(page).not.toMatch(/(src|href)="|url\(|@import/);
});

const cut = [
	['Clerk', 'Lend', null],
	['Guest', 'Lend', null],
	...['Clerk', 'Guest'].flatMap((person) =>
		['Extend', 'Return'].flatMap((name) =>
			['late', 'open'].map((state) => [person, name, state] as const)
		)
	),
	['Clerk', 'Close', 'open']
] as const;

const cutSide = cut.map(([person, name, state]) =>
	described(
		screen({
			operation: 'action',
			name,
			fields: [field('item', { choices: ['1'], allChoices: false })]
		}),
		{ person, state }
	)
);

test('a long list in many forms takes one line per set of persons, forms and states', () => {
	const run = compare({ old: cutSide, new: cutSide });
	expect(run.counts).toMatchObject({ same: 0, open: 11, unknown: 11, opens: 0 });
	const page = htmlReport(run);
	expect(page).toContain('Open differences&nbsp;<span>11</span>');
	const rows = page
		.split('<tr>')
		.slice(2)
		.map((row) => [...row.matchAll(/<span[^>]*>([^<]+)<\/span>/g)].map(([, text]) => text));
	const place = ['field item, list of choices', 'cut short', 'cut short'];
	expect(rows).toEqual([
		['Unknown', 'Loans', 'Clerk', 'Close, opened', 'open', ...place],
		[
			'Unknown',
			'8 times',
			'Loans',
			'Clerk\nGuest',
			'Extend, opened\nReturn, opened',
			'late\nopen',
			...place
		],
		['Unknown', '2 times', 'Loans', 'Clerk\nGuest', 'Lend, opened', '-', ...place]
	]);
});

test('one explanation covers a long list in every form', () => {
	const cause = 'Both sides search the items by name.';
	const values = { place: 'field item, list of choices', old: 'cut short', new: 'cut short' };
	const explanations = [{ cause, cases: { resource: 'Loans' }, ...values }];
	const run = compare({ old: cutSide, new: cutSide, explanations });
	expect(run).toMatchObject({ clean: true, counts: { open: 0, unknown: 0, intended: 11 } });
	expect(htmlReport(run).split(cause)).toHaveLength(4);
});

test('the clock reads as a date with its time zone, and two clocks never look alike', () => {
	const reportAt = (...clocks: readonly string[]) => {
		const side = clocks.map((clock) => described(screen(), { clock }));
		return htmlReport(compare({ old: side, new: [] }));
	};
	expect(reportAt('2027-01-04T13:00:00+01:00')).toContain(
		'Clock set to Jan 4, 2027, 12:00 PM UTC.'
	);
	const both = reportAt('2027-01-04T12:00:00Z', '2027-01-04T12:00:00.250Z');
	expect(both).toContain('at Jan 4, 2027, 12:00 PM UTC');
	expect(both).toContain('12:00:00.250 PM UTC');
});

test('an empty run and an equal one do not read alike', () => {
	const equal = compare({
		old: [{ case: caseOf(), description: screen() }],
		new: [described(screen())]
	});
	expect(terminalReport(equal)).toContain('Both admins show the same in every case.');
	expect(terminalReport(compare({ old: [], new: [] }))).toContain('No case was compared.');
});

test('the page wears the colours of the panel', () => {
	const themeUrl = new URL('../../ui/src/theme.css', import.meta.url);
	const theme = readFileSync(themeUrl, 'utf8');
	const page = htmlReport(run);
	const colours = [...page.matchAll(/^\s*(--[\w-]+: (?:oklch|color-mix)\(.*;)$/gm)].map(
		([, line]) => line ?? ''
	);
	expect(colours.length).toBeGreaterThan(15);
	expect(colours.filter((line) => !theme.includes(line))).toEqual([]);
});
