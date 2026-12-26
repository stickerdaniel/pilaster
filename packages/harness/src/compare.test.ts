import { expect, test } from 'vitest';
import type { Description } from '#repo/core/internal';
import type { Right } from './case.ts';
import { compare, type Collected } from './compare.ts';
import {
	action,
	caseOf,
	described,
	field,
	list,
	records,
	refused,
	saved,
	screen,
	sentCase
} from './testing/desk.ts';

const run = (old: Description, now: Description, more: Partial<Collected> = {}) =>
	compare({ old: [described(old)], new: [described(now)], ...more });

const held = (right: Right) => ({ cases: [{ case: caseOf(), right }] });

const found = (...sides: Parameters<typeof run>) =>
	run(...sides).results.flatMap(({ differences }) =>
		differences.map(({ place, old, new: now, effects }) => [place, old, now, ...effects])
	);

test.each<[string, Description, Description, string[][]]>([
	[
		'an access the old side refuses',
		refused(),
		screen({ fields: [field('note')] }),
		[['access', 'refused: NotAllowed', 'shown', 'opens']]
	],
	[
		'an access the new side refuses',
		screen({ fields: [field('note')] }),
		refused(),
		[['access', 'shown', 'refused: NotAllowed', 'closes']]
	],
	[
		'another reason to refuse',
		refused('NotAllowed'),
		refused('Gone'),
		[['reason of the refusal', 'NotAllowed', 'Gone']]
	],
	[
		'a field only one side shows',
		screen({ fields: [field('note')] }),
		screen({ fields: [field('note'), field('fee', { access: 'readOnly' })] }),
		[['field fee', 'hidden', 'read-only', 'opens']]
	],
	[
		'a field that can no longer be changed, with its choices',
		screen({ fields: [field('item', { choices: ['1', '2'], optional: true })] }),
		screen({ fields: [field('item', { access: 'readOnly' })] }),
		[['field item', 'open', 'read-only', 'closes']]
	],
	[
		'what a person reads and types into a field',
		screen({ fields: [field('item', { relation: 'Items', placement: 'Costs' })] }),
		screen({
			fields: [field('item', { title: 'Tool', kind: 'relation', optional: true, sortable: true })]
		}),
		[
			['field item, title', 'item', 'Tool'],
			['field item, kind', 'text', 'relation'],
			['field item, placement', 'Costs', 'main'],
			['field item, relation', 'Items', 'none'],
			['field item, sorting', 'not sortable', 'sortable', 'opens'],
			['field item, needed', 'required', 'optional']
		]
	],
	[
		'choices that come, go and move, and a list that is cut short',
		screen({ fields: [field('item', { choices: ['1', '2', '3', '4'] })] }),
		screen({ fields: [field('item', { choices: ['1', '3', '2', '5'], allChoices: false })] }),
		[
			['field item, choices', 'only named here: 4', 'only here: 5', 'opens', 'closes'],
			['order of the choices of field item', '2, 3', '3, 2'],
			['field item, list of choices', 'all listed', 'cut short', 'unknown']
		]
	],
	[
		'choices that are cut short on both sides, also where they name the same',
		screen({ fields: [field('item', { choices: ['1'], allChoices: false })] }),
		screen({ fields: [field('item', { choices: ['1'], allChoices: false })] }),
		[['field item, list of choices', 'cut short', 'cut short', 'unknown']]
	],
	[
		'one choice with a comma in its name and two without',
		screen({ fields: [field('item', { choices: ['1, 2'] })] }),
		screen({ fields: [field('item', { choices: ['1', '2'] })] }),
		[['field item, choices', 'only here: "1, 2"', 'only here: 1, 2', 'opens', 'closes']]
	],
	[
		'a language that a field lacks',
		screen({ fields: [field('note', { languages: ['en', 'de'] })] }),
		screen({ fields: [field('note', { languages: ['en'] })] }),
		[['field note, language de', 'offered', 'absent', 'closes']]
	],
	[
		'the words for the same choice',
		screen({ fields: [field('state', { labels: { lent: 'Lent', lost: 'Lost' } })] }),
		screen({ fields: [field('state', { labels: { lent: 'Away', lost: 'Lost' } })] }),
		[['field state, label of lent', 'Lent', 'Away']]
	],
	[
		'the order of the fields',
		screen({ fields: ['a', 'b', 'c', 'd'].map((id) => field(id)) }),
		screen({ fields: ['a', 'c', 'b', 'd'].map((id) => field(id)) }),
		[['order of the fields', 'b, c', 'c, b']]
	],
	[
		'the order of the groups',
		screen({ groups: ['main', 'Texts', 'Costs'] }),
		screen({ groups: ['main', 'Costs', 'Texts'] }),
		[['order of the groups', 'Texts, Costs', 'Costs, Texts']]
	],
	[
		'a field that stands there twice',
		screen({ fields: [field('note')] }),
		screen({ fields: [field('note'), field('note', { access: 'readOnly' })] }),
		[['field note (2)', 'hidden', 'read-only', 'opens']]
	],
	[
		'an action that runs on one side',
		screen({ actions: [action('Close')] }),
		screen({ actions: [action('Close', { availability: 'blocked', reason: 'BellRings' })] }),
		[['action Close', 'runs', 'blocked: BellRings', 'closes']]
	],
	[
		'an action that is blocked for another reason, and one that runs on a selection',
		screen({
			actions: [
				action('Close', { availability: 'blocked', reason: 'BellRings' }),
				action('Lend', { context: 'none' })
			]
		}),
		screen({
			actions: [
				action('Close', { availability: 'blocked', reason: 'TooEarly' }),
				action('Lend', { context: 'selection' })
			]
		}),
		[
			['action Close, reason', 'BellRings', 'TooEarly'],
			['action Lend, runs on', 'none', 'selection']
		]
	],
	[
		'an action of the same name in a lens and beside it',
		screen({ actions: [action('Close', { lens: 'Late' })] }),
		screen({ actions: [action('Close')] }),
		[
			['lens Late: action Close', 'runs', 'absent', 'closes'],
			['action Close', 'absent', 'runs', 'opens']
		]
	],
	[
		'records that only one side lists',
		screen({ records: records(['1', '2', '3']) }),
		screen({ records: records(['1', '3', '4']) }),
		[
			['record 2', 'listed', 'not listed', 'closes'],
			['record 4', 'not listed', 'listed', 'opens']
		]
	],
	[
		'records in another order under one sorting',
		screen({ records: records(['1', '2', '3', '4']) }),
		screen({ records: records(['1', '3', '2', '4']) }),
		[['order of the records', '2, 3', '3, 2']]
	],
	[
		'another sorting, which explains the order',
		screen({ records: records(['1', '2']) }),
		screen({ records: records(['2', '1'], { sort: { by: 'fee', descending: true } }) }),
		[['sorting of the records', 'copies ascending', 'fee descending']]
	],
	[
		'two lists that are cut short, also where they name the same',
		screen({ records: records(['1', '2'], { all: false }) }),
		screen({ records: records(['1', '2'], { all: false }) }),
		[['records named by the list', 'only the first 2', 'only the first 2', 'unknown']]
	],
	[
		'a record that a list cut short leaves out',
		screen({ records: records(['1'], { all: false }) }),
		screen({ records: records(['1', '2']) }),
		[
			['record 2', 'not named', 'listed', 'opens'],
			['records named by the list', 'only the first 1', 'all', 'unknown']
		]
	],
	[
		'filters, lenses and metrics',
		screen({ filters: ['state', 'fee'], lenses: ['Late'], metrics: [] }),
		screen({ filters: ['fee', 'state'], lenses: [], metrics: ['Takings'] }),
		[
			['order of the filters', 'state, fee', 'fee, state'],
			['lens Late', 'offered', 'absent', 'closes'],
			['metric Takings', 'absent', 'offered', 'opens']
		]
	],
	[
		'the lists of a record, with their columns',
		screen({
			lists: [
				list('repairs', { fields: ['title', 'due', 'cost'] }),
				list('bookings', { through: 'roomId' }),
				list('visits')
			]
		}),
		screen({
			lists: [
				list('bookings', { through: 'hallId' }),
				list('repairs', { fields: ['due', 'title'] }),
				list('keys')
			]
		}),
		[
			['list visits', 'offered', 'absent', 'closes'],
			['list keys', 'absent', 'offered', 'opens'],
			['order of the lists', 'repairs, bookings', 'bookings, repairs'],
			['columns of the list repairs', 'only here: cost', 'no others', 'closes'],
			['order of the columns of the list repairs', 'title, due', 'due, title'],
			['records of the list bookings', 'Loans through roomId', 'Loans through hallId']
		]
	],
	[
		'the answer to a command',
		saved(),
		saved({ response: { kind: 'modal', refers: [{ resource: 'Items', id: '7' }] } }),
		[
			['answer', 'message', 'modal'],
			['answer refers to', 'no others', 'only here: Items 7', 'opens']
		]
	],
	[
		'rows and values that a command saves',
		saved({
			changed: [
				{ resource: 'Loans', id: '1', how: 'changed', values: { fee: 1, note: '1' } },
				{ resource: 'Loans', id: '2', how: 'changed', values: { state: 'closed' } }
			]
		}),
		saved({
			changed: [
				{ resource: 'Loans', id: '1', how: 'changed', values: { note: 1 } },
				{ resource: 'Loans', id: '2', how: 'removed', values: {} },
				{ resource: 'Items', id: 'new', how: 'created', values: { name: 'Drill' } }
			]
		}),
		[
			['saved Loans 1, fee', '1', 'untouched'],
			['saved Loans 1, note', '"1"', '1'],
			['saved Loans 2', 'changed: state "closed"', 'removed'],
			['saved Items new', 'untouched', 'created: name "Drill"', 'opens']
		]
	]
])('%s', (_, old, now, differences) => {
	expect(found(old, now)).toEqual(differences);
});

test('an action that is blocked, absent or unnamed does not run on either side', () => {
	const sides = [
		[action('Close', { availability: 'blocked' })],
		[action('Close', { availability: 'blocked', reason: 'BellRings' })],
		[action('Close', { availability: 'absent' })],
		[]
	].map((actions) => screen({ actions }));
	for (const old of sides) for (const now of sides) expect(found(old, now)).toEqual([]);
});

test('the order of cases, keys, actions and rows makes no difference', () => {
	const rows = ['1', '2'].map((id) => ({
		resource: 'Loans',
		id,
		how: 'changed' as const,
		values: { fee: { net: 1, tax: 2 }, note: '' }
	}));
	const turned = rows.toReversed().map((row) => ({
		values: { note: '', fee: { tax: 2, net: 1 } },
		how: row.how,
		id: row.id,
		resource: row.resource
	}));
	const actions = [action('Close'), action('Lend')];
	const inputs = { itemId: '1', copies: 2 };
	const { clean, counts } = compare({
		old: [
			described(screen({ actions })),
			described(saved({ changed: rows }), { inputs, clock: '2027-01-04T13:00:00+01:00' })
		],
		new: [
			described(saved({ changed: turned }), { inputs: { copies: 2, itemId: '1' } }),
			described(screen({ actions: actions.toReversed() }))
		]
	});
	expect({ clean, counts }).toMatchObject({ clean: true, counts: { cases: 2, same: 2 } });
});

test('each part of a case keeps it apart from the others', () => {
	const cases = [
		{},
		{ person: 'Guest' },
		{ state: 'open' },
		{ clock: '2027-01-04T12:00:01Z' },
		{ inputs: { itemId: '1' } }
	];
	const { counts } = compare({
		old: cases.map((differs) => described(screen(), differs)),
		new: cases.map((differs, index) =>
			described(screen({ metrics: index === 0 ? [] : ['Takings'] }), differs)
		)
	});
	expect(counts).toMatchObject({ cases: 5, same: 1, open: 4 });
});

test('both sides are held against the written right, also where they agree', () => {
	const breaches = (old: Description, now: Description, right: Right) =>
		run(old, now, held(right)).results.flatMap(({ differences }) =>
			differences.map(({ place, right, breaches }) => ({ place, right, ...breaches }))
		);
	const [close, lens] = [action('Close'), action('Close', { lens: 'Late' })];
	expect(breaches(screen(), screen(), { allows: true })).toEqual([]);
	expect(breaches(refused(), refused(), { allows: false })).toEqual([]);
	expect(breaches(screen(), screen(), { allows: false })).toEqual([
		{ place: 'access', right: 'refused', old: 'beyond', new: 'beyond' }
	]);
	expect(breaches(refused(), refused(), { allows: true })).toEqual([
		{ place: 'access', right: 'allowed', old: 'below', new: 'below' }
	]);
	expect(
		breaches(
			screen({ actions: [close, lens], fields: [field('fee')] }),
			screen({ actions: [close], fields: [field('fee')] }),
			{
				allows: true,
				fields: { fee: 'readOnly', note: 'open' },
				actions: [
					{ name: 'Close', lens: null, runs: true },
					{ name: 'Close', lens: 'Late', runs: false }
				]
			}
		)
	).toEqual([
		{ place: 'field fee', right: 'read-only', old: 'beyond', new: 'beyond' },
		{ place: 'field note', right: 'open', old: 'below', new: 'below' },
		{ place: 'lens Late: action Close', right: 'does not run', old: 'beyond' }
	]);
	const lists = (...ids: readonly string[]) => screen({ records: records(ids) });
	const own = { allows: true, records: ['1', '2'] };
	expect(breaches(lists('1', '2'), lists('2', '1'), own)).toMatchObject([
		{ place: 'order of the records' }
	]);
	expect(breaches(lists('1', '3'), lists('1', '3'), own)).toEqual([
		{ place: 'record 3', right: 'not listed', old: 'beyond', new: 'beyond' },
		{ place: 'record 2', right: 'listed', old: 'below', new: 'below' }
	]);
	expect(breaches(refused(), lists('1', '2', '3'), own)).toEqual([
		{ place: 'access', right: 'allowed', old: 'below' },
		{ place: 'record 3', right: 'not listed', new: 'beyond' }
	]);
	expect(breaches(lists('1'), lists('1'), { allows: true, records: [] })).toHaveLength(1);
	expect(
		breaches(refused(), screen({ actions: [close] }), {
			allows: true,
			actions: [{ name: 'Close', lens: null, runs: false }]
		})
	).toEqual([
		{ place: 'access', right: 'allowed', old: 'below' },
		{ place: 'action Close', right: 'does not run', new: 'beyond' }
	]);
});

const explained = {
	cause: 'Guests may lend from this year on.',
	cases: { resource: 'Loans', person: 'Clerk' },
	place: 'action Lend',
	old: 'absent',
	new: 'runs'
};
const lend = screen({ actions: [action('Lend')] });

test('an explained difference is intended, and its cause stands beside it', () => {
	const { clean, counts, results } = run(screen(), lend, { explanations: [explained] });
	expect({ clean, counts }).toMatchObject({
		clean: true,
		counts: { open: 0, intended: 1, stale: 0 }
	});
	expect(results[0]?.differences).toMatchObject([{ causes: [explained.cause], open: false }]);
});

test.each([
	['another person', { cases: { person: 'Guest' } }],
	['another place', { place: 'action Close' }],
	['another old value', { old: 'blocked' }],
	['another new value', { new: 'absent' }]
])('an explanation for %s covers nothing and is reported', (_, differs) => {
	const stale = { ...explained, ...differs };
	const { clean, counts, stale: left } = run(screen(), lend, { explanations: [stale] });
	expect(clean).toBe(false);
	expect(counts).toMatchObject({ open: 1, intended: 0, stale: 1 });
	expect(left).toEqual([stale]);
});

test('an explanation is reported when the difference is gone', () => {
	const { clean, counts } = run(lend, lend, { explanations: [explained] });
	expect({ clean, counts }).toMatchObject({ clean: false, counts: { same: 1, stale: 1 } });
});

test('no explanation covers what the new side opens beyond the written right', () => {
	const right = { allows: true, actions: [{ name: 'Lend', lens: null, runs: false }] };
	const beyond = run(screen(), lend, { explanations: [explained], ...held(right) });
	expect(beyond.counts).toMatchObject({ open: 1, beyond: 1, intended: 0, stale: 0 });
	const closed = { ...explained, old: 'runs', new: 'absent' };
	const follows = run(lend, screen(), { explanations: [closed], ...held(right) });
	expect(follows.counts).toMatchObject({ open: 0, beyond: 0, intended: 1 });
});

const problemsIn = (collected: Collected) => {
	const { clean, results, unread } = compare(collected);
	expect(clean).toBe(false);
	return [
		...results.flatMap(({ compared, problems }) => (compared ? [] : problems)),
		...unread.flatMap(({ entry, problems }) => problems.map((problem) => `${entry}: ${problem}`))
	];
};

test('a case that a side lacks is a result of its own', () => {
	const one = described(screen());
	expect(problemsIn({ old: [one], new: [] })).toEqual(['the new admin lacks this case']);
	expect(problemsIn({ old: [], new: [one] })).toEqual(['the old admin lacks this case']);
	expect(problemsIn({ old: [], new: [], cases: [{ case: caseOf() }] })).toEqual([
		'the old admin lacks this case',
		'the new admin lacks this case'
	]);
	expect(compare({ old: [], new: [] }).clean).toBe(false);
});

test('a case that is there twice is not compared', () => {
	const one = described(screen());
	expect(problemsIn({ old: [one], new: [one, one] })).toEqual([
		'the new admin has this case 2 times'
	]);
	const listed = { case: caseOf(), right: { allows: true } };
	expect(problemsIn({ old: [one], new: [one], cases: [listed, listed] })).toEqual([
		'the list of cases has this case 2 times'
	]);
});

test('a description that does not fit names its case and the place', () => {
	const good = described(lend);
	const entry = (differs: object) => ({ ...good, ...differs });
	const wrong = { ...lend, actions: [{ ...action('Lend'), availability: 'maybe', reasson: null }] };
	const problems = problemsIn({ old: [good], new: [entry({ description: wrong })] });
	expect(problems).toHaveLength(2);
	expect(problems.join('\n')).toMatch(/the new admin, description\.actions\.0\.availability: /);
	expect(problems.join('\n')).toMatch(/the new admin, description\.actions\.0\.reasson: /);

	const problemOf = (now: unknown) => problemsIn({ old: [good], new: [now] }).at(-1);
	expect(problemOf(entry({ right: { allows: true } }))).toMatch(/^the new admin, right: /);
	expect(problemOf({ case: caseOf() })).toMatch(/^the new admin, description: /);
	expect(problemOf(entry({ description: { ...lend, records: null } }))).toBe(
		'the new admin, description.records: a list without a state names the records it holds'
	);
	expect(problemOf(entry({ description: saved() }))).toBe(
		'the new admin, description: says Loans create Lend, the case says Loans list'
	);
	expect(
		problemsIn({
			old: [{ case: sentCase(), description: saved() }],
			new: [{ case: sentCase(), description: screen({ operation: 'create', name: 'Lend' }) }]
		})
	).toEqual(['the new admin, description: shows a screen, the case was sent']);
	expect(problemOf(entry({ case: { ...caseOf(), clock: '2027-01-04 12:00' } }))).toMatch(
		/^entry 1 of the new admin: case\.clock: /
	);
	expect(problemOf(null)).toMatch(/^entry 1 of the new admin: case: /);
});

test('an explanation that does not fit is reported', () => {
	const { clean, unread } = run(lend, lend, { explanations: [{ ...explained, cause: '' }] });
	expect(clean).toBe(false);
	expect(unread).toMatchObject([{ entry: 'entry 1 of the explanations' }]);
});
