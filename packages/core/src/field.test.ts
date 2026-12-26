import * as Result from 'effect/Result';
import * as Schema from 'effect/Schema';
import { expect, test } from 'vitest';
import { fieldOf } from './field.ts';
import * as Admin from './internal.ts';
import { command, MayEnter } from './testing/loans.ts';

test('a choice has its labels wherever the schema stands in another', () => {
	const Wood = Admin.Choice({ oak: 'Oak', mdf: 'Fibre board' });
	const schemas = [Wood, Schema.NullOr(Wood), Schema.optionalKey(Wood.annotate({ title: 'Wood' }))];
	for (const schema of schemas) {
		const field = fieldOf('wood', schema);
		expect(field.choices.map((value) => Admin.labelOf(field, value))).toEqual([
			'Oak',
			'Fibre board'
		]);
	}
	const plain = fieldOf('wood', Schema.Literals(['oak', 'redCedar']));
	expect(plain.choices.map((value) => Admin.labelOf(plain, value))).toEqual(['Oak', 'Red cedar']);
});

test.each<[string, () => unknown, string]>([
	[
		'a choice without values',
		() => Admin.Choice({}),
		'A choice needs at least one value with its label'
	],
	[
		'an empty label',
		() => Admin.Choice({ oak: 'Oak', mdf: ' ' }),
		'The value mdf of a choice has an empty label'
	],
	[
		'one label for two values',
		() => Admin.Choice({ oak: 'Wood', mdf: 'Wood' }),
		'Two values of a choice have the label Wood, so nobody can tell them apart'
	],
	[
		'a length without its unit',
		() => fieldOf('pause', Schema.Int.annotate({ admin: { kind: 'duration' } })),
		"The schema of pause is a length of time and does not say which unit is stored. Annotate it with admin: { kind: 'duration', unit }, and one of seconds, minutes, hours, days as the unit."
	],
	[
		'half a decimal',
		() => Admin.isDecimal(1.5),
		'A decimal number has 1 to 15 decimals, and 1.5 is none of them. Use Schema.Int for a whole number'
	]
])('%s is refused when it is declared', (_, declared, mistake) => {
	expect(declared).toThrow(expect.objectContaining({ message: mistake }));
});

test.each([
	[1.25, []],
	[0.07, []],
	[-3, []],
	[1.255, ['Enter at most 2 decimals.']],
	[0.1 + 0.2, ['Enter at most 2 decimals.']]
])('%d with two decimals at most is told %j', (factor, messages) => {
	const Price = Admin.Action('Price', {
		command: command('PriceTool', { factor: Schema.Number.check(Admin.isDecimal(2)) }),
		right: MayEnter,
		title: 'Price'
	});
	const input = Admin.inputOf(Price, { record: undefined, typed: { factor }, newId: 'n1' });
	const refused = Result.isFailure(input) ? Admin.refusedInputs(Price, input.failure) : [];
	expect(refused.map(({ message }) => message)).toEqual(messages);
});
