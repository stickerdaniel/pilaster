import * as Result from 'effect/Result';
import * as Schema from 'effect/Schema';
import { expect, test } from 'vitest';
import { fieldOf } from './field.ts';
import * as Admin from './internal.ts';
import { command, MayEnter } from './testing/loans.ts';

const Named = Schema.Struct({ id: Schema.String, name: Schema.String });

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

test('several choices keep the values, the labels and the order of their declaration', () => {
	const Places = Admin.Choices({ web: 'Web shop', store: 'Store', fair: 'Fair' });
	for (const schema of [Places, Schema.NullOr(Places), Places.check(Schema.isMinLength(1))]) {
		const field = fieldOf('soldIn', schema);
		expect(field).toMatchObject({ kind: 'choices', choices: ['web', 'store', 'fair'] });
		expect(field.choices.map((value) => Admin.labelOf(field, value))).toEqual([
			'Web shop',
			'Store',
			'Fair'
		]);
	}
	expect(fieldOf('soldIn', Places).optional).toBe(true);
	expect(fieldOf('soldIn', Places.check(Schema.isMinLength(1))).optional).toBe(false);
	expect(fieldOf('woods', Schema.Array(Schema.Literals(['oak', 'mdf']))).kind).toBe('choices');
});

test('the most tags of a field are no limit for the letters of a text', () => {
	const tags = fieldOf('tags', Admin.Tags({ most: 3 }).annotate({ title: 'Labels' }));
	expect(tags).toMatchObject({ kind: 'tags', title: 'Labels', most: 3, optional: true });
	expect(tags.maxLength).toBeUndefined();
	const name = fieldOf('name', Schema.String.check(Schema.isMaxLength(3)));
	expect([name.maxLength, name.most]).toEqual([3, undefined]);
});

test('a list of references is named after its records and takes 50, or fewer', () => {
	const refers = Schema.String.pipe(Admin.refersTo(() => Named));
	const Tags = Schema.Array(refers);
	const of = (id: string, schema: Schema.Constraint) => {
		const { kind, title, most, optional, relation } = fieldOf(id, schema);
		return { kind, title, most, optional, refers: relation === Named };
	};
	const usual = { kind: 'relations', title: 'Tags', most: 50, optional: true, refers: true };
	expect(of('tagIds', Tags)).toEqual(usual);
	expect(of('tagIds', Schema.NullOr(Tags.check(Schema.isMaxLength(3))))).toEqual({
		...usual,
		most: 3
	});
	expect(of('categoryIds', Tags).title).toBe('Categories');
	expect(of('tags', Tags.annotate({ title: 'Labels' })).title).toBe('Labels');
	expect(of('tagId', refers)).toMatchObject({ kind: 'relation', title: 'Tag' });
});

test('a text with markup keeps its kind beside a help, a limit and in each language', () => {
	const help = { admin: { help: 'From the old shop.' } };
	const Limited = Admin.Markup().check(Schema.isMaxLength(500));
	for (const schema of [Admin.Markup(), Limited, Schema.NullOr(Limited)]) {
		const field = fieldOf('about', schema.annotate(help));
		expect(field).toMatchObject({ kind: 'markup', help: 'From the old shop.', optional: true });
	}
	expect(fieldOf('about', Limited).maxLength).toBe(500);
	const { texts } = fieldOf('about', Admin.Languages({ en: 'English' }).text(Admin.Markup()));
	expect(texts.map(({ kind }) => kind)).toEqual(['markup']);
});

test.each<[readonly string[], readonly string[]]>([
	[['new', 'on sale'], []],
	[[], []],
	[['new', 'new'], ['Enter each tag only once.']],
	[['a', 'b', 'c', 'd'], ['Enter at most 3 tags.']],
	[[' new'], ['Enter a tag without spaces at its beginning and its end.']],
	[[''], ['Enter a tag that is not empty.']]
])('the tags %j are told %j', (tags, messages) => {
	const Tag = Admin.Action('Tag', {
		command: command('TagTool', { tags: Admin.Tags({ most: 3 }) }),
		right: MayEnter,
		title: 'Tag'
	});
	const input = Admin.inputOf(Tag, { record: undefined, typed: { tags }, newId: 'n1' });
	const refused = Result.isFailure(input) ? Admin.refusedInputs(Tag, input.failure) : [];
	expect(refused.map(({ message }) => message)).toEqual(messages);
});

test('a value that fits no kind of its field is told nothing, and a text of the schema stays', () => {
	const Told = Schema.NullOr(Schema.Int).annotate({ message: 'Expected delivery is a day.' });
	const Move = Admin.Action('Move', {
		command: command('MoveTool', {
			size: Schema.NullOr(Schema.Int),
			whole: Schema.NullOr(Schema.Int),
			told: Told,
			inner: Schema.Array(Schema.Struct({ name: Schema.NullOr(Schema.String) }))
		}),
		right: MayEnter,
		title: 'Move'
	});
	const typed = { size: 'x', whole: 1.5, told: 'x', inner: [{ name: 5 }] };
	const input = Admin.inputOf(Move, { record: undefined, typed: typed as never, newId: 'n1' });
	const refused = Result.isFailure(input) ? Admin.refusedInputs(Move, input.failure, typed) : [];
	expect(refused.map(({ message }) => message)).toEqual([
		undefined,
		'Enter a whole number.',
		'Expected delivery is a day.',
		undefined
	]);
});

test.each<[string, () => unknown, string]>([
	[
		'a field with no room for a tag',
		() => Admin.Tags({ most: 0 }),
		'A field takes 1 tag or more, and most: 0 is no such number'
	],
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

test('a field whose check breaks over an empty text starts without a value', () => {
	const notX = Schema.makeFilter(
		(code: string) => (code[0] as string).toUpperCase() !== 'X' || 'X is taken.'
	);
	expect(Admin.initialOf(Schema.String.check(notX))).toBeUndefined();
	expect(Admin.initialOf(Schema.NullOr(Schema.String.check(notX)))).toBeNull();
});
