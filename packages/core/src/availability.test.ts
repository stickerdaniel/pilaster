import * as RpcMiddleware from 'effect/rpc/RpcMiddleware';
import * as Schema from 'effect/Schema';
import { expect, test } from 'vitest';
import * as Admin from './index.ts';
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

test('a person without the right gets absent for every state', () => {
	const mayEnter = (right: Admin.Right) => right === MayEnter;
	expect(Admin.availableOn(Desk, returned, () => true)).toEqual({
		Return: Absent,
		Reopen: Open,
		Waive: Open
	});
	expect(Admin.availableOn(Desk, returned, mayEnter)).toEqual({
		Return: Absent,
		Reopen: Open,
		Waive: Absent
	});
	expect(Admin.availableAlone(Desk, () => false)).toEqual({ Lend: Absent });
	expect(Admin.availableAlone(Desk, mayEnter)).toEqual({ Lend: Open });
});

test('after a change an action opens only when the server has shown its right on this record', () => {
	const before = Admin.availableOn(Desk, loan, () => true);
	expect(before).toEqual({ Return: Open, Reopen: Absent, Waive: Absent });
	expect(Admin.availableAfter(Desk, before, returned)).toEqual({
		Return: Absent,
		Reopen: Open,
		Waive: Absent
	});
	const nothing = Admin.availableOn(Desk, loan, () => false);
	expect(Admin.availableAfter(Desk, nothing, returned)).toEqual({
		Return: Absent,
		Reopen: Absent,
		Waive: Absent
	});
});

test('a blocked action keeps its reason on the way through JSON', () => {
	class Overdue extends Schema.TaggedError<Overdue>()('Overdue', { days: Schema.Int }) {}
	const codec = Schema.fromJsonString(Admin.Available(['Return'], Overdue));
	const available = { Return: { _tag: 'Blocked', reason: new Overdue({ days: 3 }) } } as const;
	const read = Schema.decodeUnknownSync(codec)(Schema.encodeSync(codec)(available));
	expect(read).toEqual(available);
});

test('the server tells why an action does not run, and only for one that would be open', () => {
	const reason = { _tag: 'Overdue' } as const;
	const blocks = { Return: () => reason, Reopen: () => reason };
	expect(Admin.availableOn(Desk, loan, () => true, blocks)).toEqual({
		Return: { _tag: 'Blocked', reason },
		Reopen: Absent,
		Waive: Absent
	});
	expect(Admin.availableOn(Desk, loan, () => true, { Return: () => undefined })).toMatchObject({
		Return: Open
	});
});
