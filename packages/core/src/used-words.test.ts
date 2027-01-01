import * as Schema from 'effect/Schema';
import { expect, test } from 'vitest';
import * as Admin from './internal.ts';
import { command, MayEnter, reads } from './testing/loans.ts';

const word = { admin: { offersUsed: true } } as const;
const Used = Schema.String.annotate(word);
const { text } = Admin.Languages({ en: 'English', de: 'German' });
const { choices, ...others } = reads;

const guestsWith = (
	fields: Schema.Struct.Fields,
	input: Schema.Struct.Fields = {},
	asked: Admin.Reads = reads
) => {
	const schema = Schema.Struct({ id: Schema.String, name: Schema.String, ...fields });
	class Move extends Admin.Action('Move', {
		command: command('MoveGuest', { id: Schema.String, ...input }),
		right: MayEnter,
		on: schema,
		title: 'Move',
		given: { id: 'id' }
	}) {}
	return Admin.Resource('Guests', {
		schema,
		right: MayEnter,
		reads: asked as typeof reads,
		title: 'name',
		actions: [Move]
	});
};

test.each<[string, Schema.Struct.Fields, Schema.Struct.Fields?]>([
	['a text', { city: Used }],
	['a text that may be empty', { city: Schema.NullOr(Used) }],
	['a text with a check', { city: Used.check(Schema.isMaxLength(40)) }],
	['an input with the name of the field', { city: Used }, { city: Schema.String }],
	['an input with the schema of the field', { city: Used }, { city: Used }]
])('%s can offer the texts in use', (_, fields, input) => {
	const guests = guestsWith(fields, input);
	expect(Admin.offersUsedIn(guests.schema.fields)).toEqual(['city']);
	const outlines = guests.actions.flatMap((action) => Admin.inputOutlinesOf(action, guests.schema));
	expect(outlines.map(({ offersUsed }) => offersUsed)).toEqual(input ? [true] : []);
});

test.each<[string, Schema.Struct.Fields, string]>([
	['a number', { city: Schema.Int.annotate(word) }, 'enters it as number'],
	[
		'a text of several lines',
		{ city: Schema.String.annotate({ admin: { kind: 'longText', offersUsed: true } }) },
		'enters it as longText'
	],
	['a choice', { city: Schema.Literals(['Rome', 'Bern']).annotate(word) }, 'enters it as choice'],
	[
		'a text with another look',
		{ city: Schema.String.annotate({ admin: { as: 'person', offersUsed: true } }) },
		'enters it as person'
	],
	['a text in several languages', { city: text(Used) }, 'holds a text in several languages'],
	['a secret', { city: Admin.Secret(Schema.String).annotate(word) }, 'holds a secret'],
	[
		'a secret that may be empty',
		{ city: Schema.NullOr(Admin.Secret(Schema.String).annotate(word)) },
		'holds a secret'
	],
	[
		'a secret with the look of a text',
		{ city: Admin.Secret(Schema.String).annotate({ admin: { kind: 'text', offersUsed: true } }) },
		'holds a secret'
	]
])('%s with offersUsed stops the admin at the start', (_, fields, says) => {
	expect(() => guestsWith(fields)).toThrow(
		new RegExp(`The field city of Guests has offersUsed, .*${says}`)
	);
});

const Stay = Schema.Struct({ id: Schema.String, wish: Used });
const Place = Schema.Struct({ city: Used });

test.each<[string, Schema.Struct.Fields, string]>([
	['a part', { stays: Admin.Parts(Stay, { title: 'wish' }) }, 'stays.wish'],
	['a group of fields', { home: Place }, 'home.city'],
	['a group that may be empty', { home: Schema.NullOr(Place) }, 'home.city'],
	['a group in a group', { home: Schema.Struct({ place: Place }) }, 'home.place.city']
])('%s with offersUsed stops the admin at the start', (_, fields, path) => {
	expect(() => guestsWith(fields)).toThrow(
		`The field ${path} of Guests has offersUsed, and it belongs to a part`
	);
});

test('a part that an action asks for stops the admin at the start', () => {
	const stays = Admin.Parts(Stay, { title: 'wish' });
	expect(() => guestsWith({ wish: Used }, { stays })).toThrow(
		'The input stays.wish of Move has offersUsed, and it belongs to a part'
	);
});

test('an input that is no field of the record stops the admin at the start', () => {
	expect(() => guestsWith({ city: Used }, { newCity: Used })).toThrow(
		'The input newCity of Move has offersUsed, and Guests has no field newCity with it'
	);
});

test('a resource of your own needs the query that answers', () => {
	expect(choices).toBeDefined();
	expect(() => guestsWith({ city: Used }, {}, others)).toThrow(
		'The field city of Guests has offersUsed, so the reads of Guests need the query choices'
	);
	expect(() => guestsWith({ city: Schema.String }, {}, others)).not.toThrow();
});
