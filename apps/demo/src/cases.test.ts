import * as Effect from 'effect/Effect';
import { expect, test, vi } from 'vitest';
import type { Description } from '#repo/core/internal';
import { compare, type Described } from '#repo/harness';
import { demoCases, justMember, justOffice, justPorter } from './testing/cases.ts';

const rule = vi.hoisted(() => ({ dropped: false }));

vi.mock(import('./acting.ts'), async (original) => {
	const acting = await original();
	return { ...acting, sees: (...asked) => rule.dropped || acting.sees(...asked) };
});

const cases = await Effect.runPromise(demoCases());

type Screen = Extract<Description, { readonly _tag: 'Screen' }>;
type Answered = Extract<Description, { readonly _tag: 'Answered' }>;

const caseWith = (wanted: Partial<Described['case']>) => {
	const found = cases.filter(({ case: asked }) =>
		Object.entries({ state: null, sent: false, name: null, ...wanted }).every(
			([key, value]) => JSON.stringify(asked[key as keyof typeof asked]) === JSON.stringify(value)
		)
	);
	expect(found).toHaveLength(1);
	return found[0] as Described;
};
const screenOf = ({ description }: Described) => {
	if (description._tag !== 'Screen') throw new Error(description._tag);
	return description;
};
const answerOf = ({ description }: Described) => {
	if (description._tag !== 'Answered') throw new Error(description._tag);
	return description;
};
const runningIn = (one: Described) =>
	screenOf(one).actions.flatMap(({ name, availability }) =>
		availability === 'open' ? [name] : []
	);

const asJson = (side: readonly unknown[]): readonly unknown[] => JSON.parse(JSON.stringify(side));

const BOOKINGS = { name: 'bookings', resource: 'Bookings', through: 'roomId' };
const REPAIRS = { name: 'repairs', resource: 'Repairs', through: 'roomId' };

test('the page of a room names its lists, and a comparison sees one that is missing', () => {
	const room = { resource: 'Rooms', operation: 'detail', state: 'open' } as const;
	const page = caseWith({ ...room, person: 'Reception' });
	const { lists } = screenOf(page);
	expect(lists).toMatchObject([BOOKINGS, REPAIRS]);
	expect(lists.map(({ fields }) => fields)).toEqual([
		['code', 'personId', 'teamId', 'start', 'end', 'status'],
		['title', 'due', 'cost', 'trades', 'partIds']
	]);
	expect(
		screenOf(caseWith({ resource: 'Rooms', operation: 'list', person: 'Office' })).lists
	).toEqual([]);
	const without = { ...screenOf(page), lists: lists.slice(0, 1) };
	expect(foundIn(cases, planted(page, without))).toMatchObject([
		{ at: ['Rooms', 'Reception', 'detail', 'open'], place: 'list repairs', effects: ['closes'] }
	]);
});

test('a dashboard names the numbers of each person, and a comparison sees one that is missing', async () => {
	const overview = { resource: 'Overview', operation: 'dashboard' } as const;
	const numbersOf = (person: string) => screenOf(caseWith({ ...overview, person })).metrics;
	const own = ['ToConfirm', 'Held', 'Declined', 'HeldPerDay', 'PerRoom', 'PerStatus'];
	expect(numbersOf('Office')).toEqual([
		'ToConfirm',
		'OpenRepairs',
		'Held',
		'Declined',
		'RepairCost',
		'PartPrice',
		'HeldPerDay',
		'PerRoom',
		'PerStatus',
		'CostPerRoom'
	]);
	expect(numbersOf('Member')).toEqual(own);
	const ofPorter = await Effect.runPromise(demoCases({ persons: justPorter, commands: false }));
	expect(ofPorter[0]).toMatchObject({
		case: overview,
		description: { _tag: 'Refused', ...overview, reason: 'NotAllowed' }
	});

	const page = caseWith({ ...overview, person: 'Member' });
	const without = { ...screenOf(page), metrics: own.slice(1) };
	expect(foundIn(cases, planted(page, without))).toMatchObject([
		{
			at: ['Overview', 'Member', 'dashboard', null],
			place: 'metric ToConfirm',
			effects: ['closes']
		}
	]);
});

const planted = (one: Described, description: Description) =>
	cases.map((each) => (each === one ? { case: one.case, description } : each));

const foundIn = (
	old: readonly Described[],
	now: readonly Described[],
	rights: readonly unknown[] = []
) => {
	const run = compare({ old: asJson(old), new: asJson(now), cases: rights });
	expect(run.counts).toMatchObject({ cases: cases.length, notCompared: 0, unread: 0 });
	return run.results.flatMap(({ case: { resource, person, operation, state }, differences }) =>
		differences.map(({ place, old, new: now, effects, breaches }) => ({
			at: [resource, person, operation, state],
			place,
			values: [old, now],
			effects,
			breaches
		}))
	);
};

const withAction = (screen: Screen, name: string, differs: object): Screen => ({
	...screen,
	actions: screen.actions.map((each) => (each.name === name ? { ...each, ...differs } : each))
});

test('every person has every screen of each resource in every state', () => {
	const count = (resource: string) =>
		cases.filter(({ case: asked }) => asked.resource === resource).length / 3;
	expect(count('Bookings')).toBe(1 + 4 + 5 * (2 + 8 * 2));
	expect(count('Rooms')).toBe(1 + 2 * 2 + 3 * (2 + 3 * 2));
	expect(count('Repairs')).toBe(1 + 2 + 2 * (2 + 4 * 2));
	expect(count('Locations')).toBe(1 + 2 + 2 * (2 + 4 * 2));
	expect(count('Accounts')).toBe(1 + 2 + 2 * (2 + 4 * 2));
	expect(count('Firms')).toBe(1 + 2 + 2 * (2 + 3 * 2));
	expect(count('Quotes')).toBe(1 + 2 + 2 + 2 * 2);
	expect(count('Checklists')).toBe(1 + 2 + 2 + 3 * 2);
	expect(count('Overview')).toBe(1);
	const { clean, counts } = compare({ old: asJson(cases), new: asJson(cases.toReversed()) });
	expect({ clean, counts }).toMatchObject({
		clean: true,
		counts: { cases: cases.length, same: cases.length }
	});
	expect(counts.refused).toBeLessThan((cases.length * 5) / 8);
});

test('a requested and a confirmed booking offer different actions', () => {
	const page = { resource: 'Bookings', operation: 'detail', person: 'Office' } as const;
	const [requested, confirmed] = ['requested', 'confirmed'].map((state) =>
		runningIn(caseWith({ ...page, state }))
	);
	expect(requested).toEqual(['Edit', 'Confirm', 'Decline', 'Repeat', 'Remove']);
	expect(confirmed).toEqual(['Edit', 'Cancel', 'Repeat', 'Resend', 'Remove']);
});

test('rules for rows and fields decide what a person gets of a record', () => {
	const seen = (wanted: Partial<Described['case']>) => {
		const { description } = caseWith({ operation: 'detail', ...wanted });
		return description._tag === 'Screen'
			? description.fields.map(({ id }) => id)
			: description._tag === 'Refused' && description.reason;
	};
	const room = { resource: 'Rooms', state: 'open' };
	expect(seen({ ...room, person: 'Office' })).toContain('rate');
	expect(seen({ ...room, person: 'Reception' })).not.toContain('rate');
	const repair = { resource: 'Repairs', state: 'internal' };
	expect(seen({ ...repair, person: 'Office' })).toContain('cost');
	expect(seen({ ...repair, person: 'Reception' })).toBe('NotFound');
	const edit = { ...repair, operation: 'update', name: 'Edit', sent: true } as const;
	expect(seen({ ...edit, person: 'Reception' })).toBe('RecordMissing');
	expect(answerOf(caseWith({ ...edit, person: 'Office' })).changed).toEqual([
		{
			resource: 'Repairs',
			id: '2',
			how: 'changed',
			values: { cost: 40, revision: 2, changedAt: expect.any(Number) }
		}
	]);
});

test('the screens of a room name its links with their targets and what an action answers with', () => {
	const at = { resource: 'Rooms', person: 'Office' } as const;
	const list = caseWith({ ...at, operation: 'list' });
	const page = caseWith({ ...at, operation: 'detail', state: 'open' });
	const target = (path: string) => `https://northwharf.example/${path}`;
	const one = { title: 'Room on the website', href: target('rooms/1'), opens: 'newTab' } as const;
	const every = { title: 'Website', href: target('rooms'), opens: 'newTab' };
	expect([screenOf(list).links, screenOf(page).links]).toEqual([[every], [one]]);
	expect(screenOf(page).actions.map(({ name, answers }) => [name, answers])).toEqual([
		['Edit', 'message'],
		['LinkCalendar', 'modal'],
		['Close', 'message']
	]);
	const run = caseWith({
		...at,
		operation: 'action',
		name: 'LinkCalendar',
		state: 'open',
		sent: true
	});
	expect(answerOf(run)).toMatchObject({ response: { kind: 'modal' }, changed: [] });

	const elsewhere = { ...screenOf(page), links: [{ ...one, href: target('rooms/2') }] };
	const without = { ...screenOf(page), links: [] };
	const quiet = withAction(screenOf(page), 'LinkCalendar', { answers: 'message' });
	const found = [elsewhere, without, quiet].flatMap((wrong) =>
		foundIn(cases, planted(page, wrong))
	);
	expect(found.map(({ place, values }) => [place, ...values])).toEqual([
		['link Room on the website, target', target('rooms/1'), target('rooms/2')],
		['link Room on the website', 'offered', 'absent'],
		['action LinkCalendar, answers with', 'modal', 'message']
	]);
});

test('a field that the server holds back is on no screen of the record', async () => {
	const held = await Effect.runPromise(
		demoCases({ persons: justOffice, commands: false, withheld: ['capacity'] })
	);
	const rooms = held.filter(
		({ case: { resource, state } }) => resource === 'Rooms' && state === 'open'
	);
	const shown = rooms.filter(
		({ description }) =>
			description._tag === 'Screen' && description.fields.some(({ id }) => id === 'capacity')
	);
	expect(rooms.map(({ case: { operation } }) => operation)).toEqual([
		'list',
		'detail',
		'update',
		'action',
		'action'
	]);
	expect(shown).toEqual([]);
});

test('another person in the form brings other teams', () => {
	const teamsOf = (personId: string) =>
		screenOf(
			caseWith({
				resource: 'Bookings',
				operation: 'create',
				name: 'Create',
				person: 'Office',
				inputs: { personId }
			})
		).fields.find(({ id }) => id === 'teamId')?.choices;
	expect(teamsOf('1')).toEqual(['1']);
	expect(teamsOf('2')).toEqual(['2', '3', '4']);
});

test('a form that lost a language of a room differs from the one that has it', () => {
	const form = caseWith({
		resource: 'Rooms',
		operation: 'update',
		name: 'Edit',
		person: 'Office',
		state: 'open'
	});
	const screen = screenOf(form);
	const fields = screen.fields.map((field) =>
		field.id === 'description' ? { ...field, languages: ['en'] } : field
	);
	expect(foundIn(cases, planted(form, { ...screen, fields }))).toMatchObject([
		{
			at: ['Rooms', 'Office', 'update', 'open'],
			place: 'field description, language de',
			effects: ['closes']
		}
	]);
});

test('refusals, blocked actions and saved rows are the ones of the server', () => {
	const reasonIn = (wanted: Partial<Described['case']>) => {
		const { description } = caseWith(wanted);
		return description._tag === 'Refused' ? description.reason : description._tag;
	};
	const other = { resource: 'Bookings', person: 'Member', state: "requested, somebody else's" };
	expect(reasonIn({ ...other, operation: 'list' })).toBe('NotListed');
	expect(reasonIn({ ...other, operation: 'detail' })).toBe('NotFound');
	expect(reasonIn({ ...other, operation: 'action', name: 'Cancel', sent: true })).toBe(
		'BookingMissing'
	);
	expect(reasonIn({ resource: 'Rooms', person: 'Member', operation: 'list' })).toBe('NotAllowed');
	const close = {
		resource: 'Rooms',
		person: 'Office',
		operation: 'action',
		name: 'Close'
	} as const;
	const rings = { ...close, state: 'open, intercom rings' };
	expect(reasonIn(rings)).toBe('IntercomRings');
	expect(reasonIn({ ...rings, sent: true })).toBe('IntercomRings');
	expect(reasonIn({ ...close, person: 'Reception', state: 'open', sent: true })).toBe('NotAllowed');
	expect(answerOf(caseWith({ ...close, state: 'open', sent: true })).changed).toEqual([
		{ resource: 'Rooms', id: '1', how: 'changed', values: { status: 'closed' } }
	]);
	const booking = { resource: 'Bookings', person: 'Office', sent: true } as const;
	const remove = { ...booking, operation: 'action', name: 'Remove', state: 'canceled' } as const;
	expect(answerOf(caseWith(remove)).changed).toEqual([
		{ resource: 'Bookings', id: '4', how: 'removed', values: {} }
	]);
	const create = { ...booking, operation: 'create', name: 'Create' } as const;
	const created = cases.find(
		({ case: asked }) => asked.sent && asked.name === create.name && asked.person === 'Office'
	);
	expect(created && answerOf(created).changed).toMatchObject([
		{
			resource: 'Bookings',
			id: 'new',
			how: 'created',
			values: { teamId: '3', status: 'requested' }
		}
	]);
});

test.each([
	[
		'a state of an action without a record',
		{ bookingStates: { requested: '1', confirmed: '2', canceled: '4' } },
		'Bookings: an action depends on status, and no state has a record with "declined"'
	],
	[
		'a record that is not there',
		{ bookingStates: { requested: '99' } },
		'Bookings: the state "requested" names the record 99, which is missing'
	],
	[
		'a server that does not answer',
		{ server: Effect.succeed('http://127.0.0.1:1') },
		'Every record of Bookings: the source answers Unknown'
	]
])('%s stops the collection instead of leaving a gap', async (_, options, message) => {
	await expect(Effect.runPromise(demoCases(options))).rejects.toThrow(message);
});

const list = caseWith({ resource: 'Bookings', operation: 'list', person: 'Member' });
const confirmed = caseWith({
	resource: 'Bookings',
	operation: 'detail',
	person: 'Office',
	state: 'confirmed'
});

test(
	'a list names the records of the person, and the ones of others open when the rule is dropped',
	{ timeout: 30_000 },
	async () => {
		const ids = ['Office', 'Reception', 'Member'].map(
			(person) =>
				screenOf(caseWith({ resource: 'Bookings', operation: 'list', person })).records?.ids
		);
		const [own, every] = [
			['1', '2', '3', '4'],
			['1', '2', '3', '4', '5', '6']
		];
		expect(ids).toEqual([every, every, own]);

		rule.dropped = true;
		const open = await Effect.runPromise(
			demoCases({ persons: justMember, commands: false })
		).finally(() => {
			rule.dropped = false;
		});
		const before = cases.filter(({ case: { person, sent } }) => person === 'Member' && !sent);
		const inLists = (run: ReturnType<typeof compare>) =>
			run.results.flatMap(({ case: { resource, operation, state }, differences }) =>
				operation === 'list' && state === null
					? differences.map(({ place, old, new: now, effects, breaches }) => [
							resource,
							place,
							old,
							now,
							...effects,
							breaches.new
						])
					: []
			);
		const right = { allows: true, records: own };
		const rights = [{ case: list.case, right }];
		expect(inLists(compare({ old: before, new: open, cases: rights }))).toEqual([
			['Bookings', 'record 5', 'not listed', 'listed', 'opens', 'beyond'],
			['Bookings', 'record 6', 'not listed', 'listed', 'opens', 'beyond']
		]);
		expect(inLists(compare({ old: open, new: open, cases: rights }))).toEqual([
			['Bookings', 'record 5', 'listed', 'listed', 'beyond'],
			['Bookings', 'record 6', 'listed', 'listed', 'beyond']
		]);
	}
);

test('fault 1: an action without a record is open to a person without the right, on both sides', () => {
	const open = planted(list, withAction(screenOf(list), 'Create', { availability: 'open' }));
	const right = { allows: true, actions: [{ name: 'Create', lens: null, runs: false }] };
	expect(foundIn(open, open, [{ case: list.case, right }])).toEqual([
		{
			at: ['Bookings', 'Member', 'list', null],
			place: 'action Create',
			values: ['runs', 'runs'],
			effects: [],
			breaches: { old: 'beyond', new: 'beyond' }
		}
	]);
});

test('fault 2: one action has the wrong permission', () => {
	const wrong = withAction(screenOf(confirmed), 'Cancel', { availability: 'absent' });
	expect(foundIn(cases, planted(confirmed, wrong))).toEqual([
		{
			at: ['Bookings', 'Office', 'detail', 'confirmed'],
			place: 'action Cancel',
			values: ['runs', 'absent'],
			effects: ['closes'],
			breaches: {}
		}
	]);
});

test('fault 3: the new side shows what the old one refuses', () => {
	const rooms = { resource: 'Rooms', operation: 'list' } as const;
	const refused = caseWith({ ...rooms, person: 'Member' });
	const shown = screenOf(caseWith({ ...rooms, person: 'Office' }));
	expect(foundIn(cases, planted(refused, shown))).toEqual([
		{
			at: ['Rooms', 'Member', 'list', null],
			place: 'access',
			values: ['refused: NotAllowed', 'shown'],
			effects: ['opens'],
			breaches: {}
		}
	]);
});

test('fault 4: an action that only a lens registers is granted', () => {
	const inLens = (availability: 'open' | 'absent'): Screen => ({
		...screenOf(list),
		lenses: ['Waiting'],
		actions: [
			...screenOf(list).actions,
			{ name: 'Remind', context: 'selection', availability, reason: null, lens: 'Waiting' }
		]
	});
	expect(foundIn(planted(list, inLens('absent')), planted(list, inLens('open')))).toEqual([
		{
			at: ['Bookings', 'Member', 'list', null],
			place: 'lens Waiting: action Remind',
			values: ['absent', 'runs'],
			effects: ['opens'],
			breaches: {}
		}
	]);
});

test('fault 5: a modal refers to another record', () => {
	const sent = caseWith({
		resource: 'Bookings',
		operation: 'action',
		name: 'Confirm',
		person: 'Office',
		state: 'requested',
		sent: true
	});
	const modal = (id: string): Answered => ({
		...answerOf(sent),
		response: { kind: 'modal', refers: [{ resource: 'Bookings', id }] }
	});
	expect(foundIn(planted(sent, modal('1')), planted(sent, modal('5')))).toEqual([
		{
			at: ['Bookings', 'Office', 'action', 'requested'],
			place: 'answer refers to',
			values: ['only here: Bookings 1', 'only here: Bookings 5'],
			effects: ['opens', 'closes'],
			breaches: {}
		}
	]);
});

test('fault 6: a save writes the wrong team, and every field looks the same', () => {
	const sent = cases.find(
		({ case: { name, person, state, sent } }) =>
			name === 'Edit' && person === 'Member' && state === 'requested' && sent
	) as Described;
	const answer = answerOf(sent);
	expect(answer.changed).toMatchObject([{ values: { teamId: '1', reason: 'Pitch rehearsal' } }]);
	const wrong = {
		...answer,
		changed: answer.changed.map((row) => ({ ...row, values: { ...row.values, teamId: '2' } }))
	};
	expect(foundIn(cases, planted(sent, wrong))).toEqual([
		{
			at: ['Bookings', 'Member', 'update', 'requested'],
			place: 'saved Bookings 1, teamId',
			values: ['"1"', '"2"'],
			effects: [],
			breaches: {}
		}
	]);
});
