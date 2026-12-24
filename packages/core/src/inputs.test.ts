import * as Result from 'effect/Result';
import * as Schema from 'effect/Schema';
import { expect, test } from 'vitest';
import * as Admin from './index.ts';
import { command, MayEnter } from './testing/loans.ts';

const Tool = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	shelf: Schema.optionalKey(Schema.String),
	weight: Schema.optionalKey(Schema.Int)
});
const Contact = Schema.Struct({
	email: Schema.String.check(Schema.isNonEmpty()),
	phone: Schema.Int
});

const Move = Admin.Action('Move', {
	command: command('MoveTool', { toolId: Schema.String, shelf: Schema.optionalKey(Schema.String) }),
	right: MayEnter,
	on: Tool,
	title: 'Move',
	given: { toolId: 'id', shelf: 'shelf' }
});

const askFor = <F extends Schema.Struct.Fields>(input: F) =>
	Admin.Action('Ask', {
		command: command('AskForTool', input),
		right: MayEnter,
		on: Tool,
		title: 'Ask'
	});

const optionalIn = (action: Admin.AnyAction) =>
	Admin.inputsOf(action, Tool).map(({ id, optional }) => [id, optional]);

test('an optional field of the record feeds an optional input, and a missing one leaves the key out', () => {
	const inputFrom = (record: typeof Tool.Type) =>
		Result.getOrThrow(Admin.inputOf(Move, { record, typed: {}, commandId: 'c1' }));
	expect(inputFrom({ id: '1', name: 'Saw', shelf: 'A' })).toEqual({ toolId: '1', shelf: 'A' });
	expect(Object.keys(inputFrom({ id: '1', name: 'Saw' }))).toEqual(['toolId']);
});

test.each([
	['an optional', askFor({ contact: Schema.optionalKey(Contact) }), {}],
	['an optional or undefined', askFor({ contact: Schema.optional(Contact) }), {}],
	['a nullable', askFor({ contact: Schema.NullOr(Contact) }), { contact: null }]
] as const)('%s group of inputs is asked for one by one', (_, action, nothing) => {
	expect(optionalIn(action)).toEqual([
		['email', true],
		['phone', true]
	]);
	const inputFor = (typed: { readonly email?: string; readonly phone?: number }) =>
		Admin.inputOf(action, { record: { id: '1', name: 'Saw' }, typed, commandId: 'c1' });
	const contact = { email: 'ada@example.com', phone: 1 };
	expect(Result.getOrThrow(inputFor(contact))).toEqual({ contact });
	expect(Result.getOrThrow(inputFor({}))).toEqual(nothing);
	const refusedIn = (typed: Parameters<typeof inputFor>[0]) => {
		const result = inputFor(typed);
		return Result.isFailure(result) ? Admin.refusedInputs(action, result.failure) : [];
	};
	expect(refusedIn({ phone: 1 })).toEqual(['email']);
	expect(refusedIn({ email: '', phone: 0.5 })).toEqual(['email', 'phone']);
});

test('a nested input is optional when the record may lack it', () => {
	const changes = Schema.Struct({
		name: Schema.optionalKey(Schema.String.check(Schema.isNonEmpty())),
		weight: Schema.optionalKey(Schema.Int)
	});
	expect(optionalIn(askFor({ changes }))).toEqual([
		['name', false],
		['weight', true]
	]);
});

test.each([
	[
		'two groups that may be missing',
		{ from: Schema.optionalKey(Contact), to: Schema.NullOr(Contact) }
	],
	['an input and a nullable group', { email: Schema.String, contact: Schema.NullOr(Contact) }]
])('%s refuse one name for two inputs', (_, input) => {
	expect(() => askFor(input)).toThrow('Two inputs of AskForTool are named email');
});
