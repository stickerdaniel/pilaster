import * as RpcMiddleware from 'effect/rpc/RpcMiddleware';
import * as Schema from 'effect/Schema';
import { expect, test } from 'vitest';
import * as Admin from './internal.ts';
import { command, Loans, MayEnter, reads } from './testing/loans.ts';

class MayWaive extends RpcMiddleware.Service<MayWaive>()('Test/MayWaive') {}

const on = Loans.schema;
const given = { loanId: 'id' } as const;
const input = { loanId: Schema.String };
const waive = { ...command('WaiveFee', input), middleware: [MayEnter, MayWaive] as const };

const Desk = Admin.Resource('Desk', {
	schema: on,
	right: MayEnter,
	reads,
	title: 'itemId',
	create: Loans.create,
	actions: [
		Admin.Action('Return', {
			command: command('ReturnItem', input),
			right: MayEnter,
			on,
			title: 'Return',
			when: { state: ['open'] },
			given
		}),
		Admin.Action('Reopen', {
			command: command('ReopenLoan', input),
			right: MayEnter,
			on,
			title: 'Reopen',
			when: { state: ['returned'] },
			given
		}),
		Admin.Action('Waive', {
			command: waive,
			right: MayWaive,
			on,
			title: 'Waive fee',
			when: { state: ['returned'] },
			given
		})
	]
});

const loan = {
	id: 'l1',
	itemId: 'i1',
	state: 'open',
	copies: 1,
	urgent: false,
	fee: null,
	note: ''
} as const;
const returned = { ...loan, state: 'returned' } as const;

const Open = { _tag: 'Open' };
const Absent = { _tag: 'Absent' };
const everyRight = { holds: () => true, now: 0 };

test('a person without the right gets absent for every state', () => {
	const mayEnter = (right: Admin.Right) => right === MayEnter;
	expect(Admin.availableOn(Desk, returned, everyRight)).toEqual({
		Return: Absent,
		Reopen: Open,
		Waive: Open
	});
	expect(Admin.availableOn(Desk, returned, { holds: mayEnter, now: 0 })).toEqual({
		Return: Absent,
		Reopen: Open,
		Waive: Absent
	});
	expect(Admin.availableAlone(Desk, () => false)).toEqual({ Lend: Absent });
	expect(Admin.availableAlone(Desk, mayEnter)).toEqual({ Lend: Open });
});

test('after a change an action opens only when the server has shown its right on this record', () => {
	const before = Admin.availableOn(Desk, loan, everyRight);
	expect(before).toEqual({ Return: Open, Reopen: Absent, Waive: Absent });
	expect(Admin.availableAfter(Desk, before, returned)).toEqual({
		Return: Absent,
		Reopen: Open,
		Waive: Absent
	});
	const nothing = Admin.availableOn(Desk, loan, { holds: () => false, now: 0 });
	expect(Admin.availableAfter(Desk, nothing, returned)).toEqual({
		Return: Absent,
		Reopen: Absent,
		Waive: Absent
	});
});

test('a blocked action keeps its reason on the way through JSON', () => {
	class Overdue extends Schema.TaggedError<Overdue>()('Overdue', { days: Schema.Int }) {}
	const codec = Schema.fromJsonString(Admin.Available(['Reopen'], { Return: Overdue }));
	const available = {
		Reopen: { _tag: 'Open' },
		Return: { _tag: 'Blocked', reason: new Overdue({ days: 3 }) }
	} as const;
	const read = Schema.decodeUnknownSync(codec)(Schema.encodeSync(codec)(available));
	expect(read).toEqual(available);
});

test('the server tells why an action does not run, and only for one that would be open', () => {
	const reason = { _tag: 'Overdue' } as const;
	const blocks = { Return: () => reason, Reopen: () => reason };
	expect(Admin.availableOn(Desk, loan, { ...everyRight, blocks })).toEqual({
		Return: { _tag: 'Blocked', reason },
		Reopen: Absent,
		Waive: Absent
	});
	expect(
		Admin.availableOn(Desk, loan, { ...everyRight, blocks: { Return: () => undefined } })
	).toMatchObject({
		Return: Open
	});
});

test('an action with a time waits, runs and goes, and each answer names its next change', () => {
	const early = { _tag: 'TooEarly' } as const;
	const returnDuring = (during: object) =>
		Admin.Resource('Timed', {
			schema: on,
			right: MayEnter,
			reads,
			title: 'itemId',
			actions: [
				Admin.Action('Return', {
					command: command('ReturnItem', input),
					right: MayEnter,
					on,
					title: 'Return',
					when: { state: ['open'] },
					during: () => during,
					given
				})
			]
		});
	const answersOf = (during: object, record: typeof loan | typeof returned = loan) =>
		[9, 10, 19, 20].map(
			(now) => Admin.availableOn(returnDuring(during), record, { ...everyRight, now }).Return
		);
	const waits = { _tag: 'Blocked', reason: early, changesAt: 10 };
	const runs = { ...Open, changesAt: 20 };
	expect(answersOf({ from: 10, until: 20, early })).toEqual([waits, runs, runs, Absent]);
	expect(answersOf({ from: 10, until: 20 })).toEqual([
		{ ...Absent, changesAt: 10 },
		runs,
		runs,
		Absent
	]);
	expect(answersOf({ from: 10, early })).toEqual([waits, Open, Open, Open]);
	expect(answersOf({ until: 20 })).toEqual([runs, runs, runs, Absent]);
	expect(answersOf({ from: 10, until: 20, early }, returned)).toEqual([
		Absent,
		Absent,
		Absent,
		Absent
	]);
	const available = Admin.availableOn(returnDuring({ from: 10, until: 20, early }), loan, {
		holds: () => false,
		now: 9
	});
	expect(available).toEqual({ Return: Absent });
	expect(Admin.nextChangeIn([{ A: runs, B: Open }, { A: waits }, {}])).toBe(10);
	expect(Admin.nextChangeIn([{ A: Open }])).toBeUndefined();
});

test('a rule that reads a withheld field answers absent, whatever the field holds', () => {
	const offered = (rule: object, withheld: readonly string[]) => {
		const resource = Admin.Resource('Ruled', {
			schema: on,
			right: MayEnter,
			reads,
			title: 'itemId',
			actions: [
				Admin.Action('Return', {
					command: command('ReturnItem', input),
					right: MayEnter,
					on,
					title: 'Return',
					given,
					...rule
				})
			]
		});
		return Admin.availableOn(resource, loan, { ...everyRight, withheld }).Return;
	};
	const rules = [
		{ when: { state: ['open'] } },
		{ during: ({ copies }: typeof loan) => ({ until: copies }) },
		{ blockedBy: ({ note }: typeof loan) => (note.trim() ? { _tag: 'Noted' } : undefined) },
		{ during: () => ({ from: 5 }), blockedBy: ({ fee }: typeof loan) => fee ?? undefined }
	];
	expect(rules.map((rule) => offered(rule, []))).toEqual([
		Open,
		{ ...Open, changesAt: 1 },
		Open,
		{ ...Absent, changesAt: 5 }
	]);
	expect(rules.map((rule) => offered(rule, ['state', 'copies', 'note', 'fee']))).toEqual([
		Absent,
		Absent,
		Absent,
		{ ...Absent, changesAt: 5 }
	]);
	expect(offered({ when: { state: ['returned'] } }, ['state'])).toEqual(Absent);
	expect(offered({ when: { urgent: [false] } }, ['state'])).toEqual(Open);
});

test('a rule that holds an action back is asked only in the time of the action', () => {
	const asked: number[] = [];
	const resource = Admin.Resource('Timed', {
		schema: on,
		right: MayEnter,
		reads,
		title: 'itemId',
		actions: [
			Admin.Action('Return', {
				command: command('ReturnItem', input),
				right: MayEnter,
				on,
				title: 'Return',
				given,
				during: () => ({ from: 5, until: 10 }),
				blockedBy: () => {
					asked.push(now);
					return undefined;
				}
			})
		]
	});
	let now = 0;
	for (now of [4, 5, 9, 10]) Admin.availableOn(resource, loan, { ...everyRight, now });
	expect(asked).toEqual([5, 9]);
});
