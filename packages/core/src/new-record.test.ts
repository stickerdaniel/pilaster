import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import { expect, test } from 'vitest';
import * as Admin from './internal.ts';
import { command, MayEnter, reads } from './testing/loans.ts';

const Filled = Schema.String.check(Schema.isNonEmpty());

const mayCreate = (
	rule: object,
	name: Schema.Constraint,
	input: Schema.Constraint = name,
	holds = true
) => {
	const Crates = Admin.Resource('Crates', {
		schema: Schema.Struct({ id: Schema.String, name }),
		right: MayEnter,
		reads,
		title: 'name',
		access: { name: rule },
		create: Admin.Action('Pack', {
			command: command('PackCrate', { name: input }),
			right: MayEnter,
			title: 'Pack'
		})
	} as never);
	return Admin.mayCreate(Crates, 'bo', () => holds);
};
const closed = { readOnly: ({ person }: { readonly person: string }) => person === 'bo' };

interface Case {
	readonly what: string;
	readonly may: boolean;
	readonly field: Schema.Constraint;
	readonly input?: Schema.Constraint;
}
const CASES: readonly Case[] = [
	{ what: 'a text', may: false, field: Filled },
	{ what: 'a number', may: false, field: Schema.Int },
	{ what: 'a choice', may: false, field: Schema.Literals(['small', 'large']) },
	{ what: 'a text that may stay empty', may: true, field: Schema.String },
	{ what: 'a text that may be missing', may: true, field: Schema.NullOr(Filled) },
	{ what: 'a yes or no', may: true, field: Schema.Boolean },
	{
		what: 'a text that starts with a value',
		may: true,
		field: Filled.pipe(Schema.withDecodingDefaultKey(Effect.succeed('Crate')))
	},
	{
		what: 'a text made on save',
		may: true,
		field: Filled.pipe(Schema.withDecodingDefaultKey(Effect.sync(() => 'K-1'))),
		input: Schema.optionalKey(Filled)
	}
];
test.each(CASES)('a person who may not fill in $what: may create is $may', (each) => {
	expect(mayCreate({}, each.field, each.input)).toBe(true);
	expect(mayCreate(closed, each.field, each.input)).toBe(each.may);
});

test.each([
	['a choice', Schema.Literals(['small', 'large'])],
	['a text', Filled]
])('%s that is fixed once it is set is filled in for a new record', (_, field) => {
	const readOnly = ({ values }: { values: { name?: unknown } }) => !!values.name;
	expect(mayCreate({ readOnly }, field)).toBe(true);
});

test('a person without the right creates nothing', () => {
	expect(mayCreate({}, Filled, Filled, false)).toBe(false);
});
