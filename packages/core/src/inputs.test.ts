import * as Effect from 'effect/Effect';
import * as Result from 'effect/Result';
import * as Schema from 'effect/Schema';
import { expect, test } from 'vitest';
import * as Admin from './internal.ts';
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
		Result.getOrThrow(Admin.inputOf(Move, { record, typed: {}, newId: 'n1' }));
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
		Admin.inputOf(action, { record: { id: '1', name: 'Saw' }, typed, newId: 'n1' });
	const contact = { email: 'ada@example.com', phone: 1 };
	expect(Result.getOrThrow(inputFor(contact))).toEqual({ contact });
	expect(Result.getOrThrow(inputFor({}))).toEqual(nothing);
	const refusedIn = (typed: Parameters<typeof inputFor>[0]) => {
		const result = inputFor(typed);
		if (Result.isSuccess(result)) return [];
		return Admin.refusedInputs(action, result.failure).map(({ input }) => input);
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

test('a value the command refuses is told at its input, in the words of the schema', () => {
	const short = Schema.isMaxLength(3, { message: 'At most 3 letters.' });
	const action = askFor({
		code: Schema.String.check(short),
		weight: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 9 })),
		size: Schema.Int,
		tag: Schema.String.check(Schema.makeFilter((tag) => tag === 'new' || 'Only new tools.'))
	});
	const typed = { code: 'abcd', weight: 20, size: 2.5, tag: 'old' };
	const input = Admin.inputOf(action, { record: { id: '1', name: 'Saw' }, typed, newId: 'n1' });
	expect(Admin.refusedInputs(action, Result.getOrThrow(Result.flip(input)))).toEqual([
		{ input: 'code', message: 'At most 3 letters.' },
		{ input: 'weight', message: 'Enter a value between 1 and 9.' },
		{ input: 'size', message: 'Enter a whole number.' },
		{ input: 'tag', message: 'Only new tools.' }
	]);
});

test('the button of an action follows its title, also when a copy changes the title', () => {
	const Lift = Admin.Action('Lift', { command: Move.command, right: MayEnter, title: 'Lift' });
	expect(Admin.submitOf(Lift)).toBe('Lift');
	expect(Admin.submitOf({ ...Lift, title: 'Lift tool' })).toBe('Lift tool');
	expect(Admin.submitOf({ ...Lift, title: 'Lift tool', submit: 'Go' })).toBe('Go');
});

test.each([
	[
		'from its constructor',
		Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed('K-1'))),
		'has a default from Schema.withConstructorDefault'
	],
	[
		'that comes later',
		Schema.String.pipe(
			Schema.withDecodingDefaultKey(Effect.delay(Effect.succeed('K-1'), '1 millis'))
		),
		'has a default that gives no value at once'
	]
])('an input with a default %s is refused', (_, code, reason) => {
	const inputs: readonly Schema.Struct.Fields[] = [{ code }, { tool: Schema.Struct({ code }) }];
	for (const input of inputs)
		expect(() => askFor(input)).toThrow(`The input code of AskForTool ${reason}`);
});

test('an input that a form could only send empty is refused', () => {
	const code = (made: Effect.Effect<string>) =>
		Schema.String.pipe(Schema.withDecodingDefaultKey(made));
	const generated = code(Effect.sync(() => 'K-1'));
	const refused: readonly Schema.Struct.Fields[] = [
		{ code: generated },
		{ tool: Schema.Struct({ code: generated }) }
	];
	for (const input of refused)
		expect(() => askFor(input)).toThrow('The input code of AskForTool has a default');
	expect(() => askFor({ code: code(Effect.succeed('K-1')) })).not.toThrow();
	expect(() => askFor({ code: Schema.optionalKey(Schema.String) })).not.toThrow();
});
