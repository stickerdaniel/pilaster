import * as Result from 'effect/Result';
import * as Schema from 'effect/Schema';
import { describe, expect, test } from 'vitest';
import * as Admin from './internal.ts';
import { command, MayEnter, reads } from './testing/loans.ts';

const TYPED = 'a made-up word';

const fields = {
	id: Schema.String,
	name: Schema.String,
	password: Schema.NullOr(Admin.Secret(Schema.String.check(Schema.isMinLength(8)))),
	pin: Admin.Secret(Schema.String.check(Schema.isMaxLength(20)))
};
const Account = Schema.Struct(fields);
const ofAccount = (field: 'password' | 'pin') => {
	const value = Admin.secretIn(fields[field])?.value ?? Schema.String;
	const shown = Schema.String.annotate({ secret: { value, of: 'Account' } });
	return field === 'password' ? Schema.NullOr(shown) : shown;
};
const Shown = Schema.Struct({ ...fields, password: ofAccount('password'), pin: ofAccount('pin') });
const stored = { id: '7', name: 'Mail', password: 'mark', pin: 'mark' };

const Edit = Admin.Action('Edit', {
	title: 'Edit',
	command: command('EditAccount', {
		id: Schema.String,
		changes: Schema.Struct(Admin.changesOf({ name: fields.name, password: fields.password }))
	}),
	right: MayEnter,
	on: Shown,
	given: { id: 'id' }
});

describe('what a person types into a secret', () => {
	const sentFor = (typed: object) =>
		Admin.inputOf(Edit, { record: stored as never, typed, newId: 'n1' });

	test('goes out as a value to be sealed for this record', () => {
		expect(Result.getOrThrow(sentFor({ password: TYPED }))).toEqual({
			id: '7',
			changes: { password: { subject: 'Account/7', box: `plain.${JSON.stringify(TYPED)}` } }
		});
		expect(Result.getOrThrow(sentFor({ password: null }))).toEqual({
			id: '7',
			changes: { password: null }
		});
		expect(Result.getOrThrow(sentFor({ name: 'Post' }))).toEqual({
			id: '7',
			changes: { name: 'Post' }
		});
	});

	test('is refused below its field when it does not fit', () => {
		const sent = sentFor({ password: 'short' });
		if (Result.isSuccess(sent)) throw new Error('The input fits');
		expect(Admin.refusedInputs(Edit, sent.failure, { password: 'short' }, stored)).toEqual([
			{ input: 'password', message: expect.any(String) }
		]);
	});

	test('is one input with the length of the text inside', () => {
		const asked = Admin.Action('Lock', {
			title: 'Lock',
			command: command('LockAccount', { id: Schema.String, pin: fields.pin }),
			right: MayEnter,
			on: Shown,
			given: { id: 'id' }
		});
		expect(
			Admin.inputsOf(asked, Shown).map(({ id, kind, maxLength }) => [id, kind, maxLength])
		).toEqual([['pin', 'secret', 20]]);
	});
});

describe('the start refuses', () => {
	const declaring = (options: object, more: Schema.Struct.Fields = {}) =>
		Admin.Resource('Accounts', {
			schema: Schema.Struct({ ...fields, at: Schema.Int, until: Schema.Int, ...more }),
			right: MayEnter,
			reads,
			title: 'name',
			...options
		} as never);
	const action = (input: Schema.Struct.Fields, options: object = {}) =>
		Admin.Action('Lock', {
			title: 'Lock',
			command: command('LockAccount', { id: Schema.String, ...input }),
			right: MayEnter,
			on: Shown,
			given: { id: 'id' },
			...options
		} as never);
	const time = Schema.Int.annotate({ admin: { kind: 'dateTime' } });

	test.each([
		['the title', { title: 'password' }],
		['the search', { search: ['password'] }],
		['a filter', { filters: ['password'] }],
		['a sort', { sorts: ['password'] }]
	])('a secret as %s', (_, options) => {
		expect(() => declaring(options)).toThrow(
			'Accounts searches, filters, sorts or names its records by password, and this field holds a secret'
		);
	});

	test('a filter that would tell which records have a secret', () => {
		const code = Schema.NullOr(Admin.Secret(Schema.String));
		expect(() => declaring({ filters: ['code'] }, { code })).toThrow(
			'by code, and this field holds a secret'
		);
	});

	test('a secret below the title and in a cell of the list', () => {
		expect(() => declaring({ subtitle: 'password' })).toThrow(
			'The subtitle of Accounts is password'
		);
		expect(() => declaring({ update: Edit, editInList: ['password'] })).toThrow(
			'a cell has no editor for the kind secret'
		);
	});

	test('a secret as the name in a calendar', () => {
		const calendar = { start: 'at', end: 'until', name: ['password'] };
		expect(() => declaring({ calendar }, { at: time, until: time })).toThrow(
			'The calendar of Accounts names its records by password, and this field holds a secret'
		);
	});

	test('a secret in a part', () => {
		const Part = Schema.Struct({ id: Schema.String, name: Schema.String, pin: fields.pin });
		expect(() => Admin.Parts(Part, { title: 'name' })).toThrow(
			'The field pin of a part holds a secret'
		);
	});

	test('a secret as the input of an action on many records', () => {
		expect(() => action({ pin: fields.pin }, { many: true })).toThrow(
			'The input pin of Lock takes a secret, and a run keeps what a person typed for 7 days'
		);
	});

	test('a secret that the page would have to give', () => {
		expect(() => action({ pin: fields.pin }, { given: { id: 'id', pin: 'pin' } })).toThrow(
			'Lock fills pin with given'
		);
	});

	test('a secret for a record without one', () => {
		const Plain = Schema.Struct({ id: Schema.String, name: Schema.String });
		expect(() => declaring({ schema: Plain, actions: [action({ pin: fields.pin })] })).toThrow(
			'The input pin of Lock takes a secret, and no field of Accounts holds one'
		);
	});

	test('a secret of something else than a text', () => {
		expect(() => Admin.Secret(Schema.Trim)).toThrow('A secret holds one text');
		expect(() => Admin.Secret(Schema.Literals(['a', 'b']))).toThrow('A secret holds one text');
	});
});

test('a record with a secret in its page alone starts', () => {
	expect(() =>
		Admin.Resource('Accounts', { schema: Account, right: MayEnter, reads, title: 'name' } as never)
	).not.toThrow();
});
