import * as Schema from 'effect/Schema';
import { afterEach, beforeAll, expect, test, vi } from 'vitest';
import * as Admin from '#repo/core/internal';
import { bindField } from './bind.ts';
import { fieldTypes } from './registry.ts';

beforeAll(() => fieldTypes.entries.load?.());
afterEach(() => vi.unstubAllGlobals());

const speak = (lang: string) => vi.stubGlobal('document', { documentElement: { lang } });

const bind = (schema: Schema.Constraint) =>
	bindField<unknown>(fieldTypes, Admin.fieldOf('field', schema));

const HOME = {
	street: 'Hafenstraße 12',
	line2: 'Gate B',
	postalCode: '20457',
	city: 'Hamburg',
	country: 'DE'
};

test.each([
	['de', 'Hafenstraße 12, Gate B, 20457 Hamburg, Deutschland'],
	['fr', 'Hafenstraße 12, Gate B, 20457 Hamburg, Allemagne'],
	['en', 'Hafenstraße 12, Gate B, Hamburg 20457, Germany'],
	['en-DE', 'Hafenstraße 12, Gate B, 20457 Hamburg, Germany'],
	['ja', 'ドイツ, 20457 Hamburg, Hafenstraße 12, Gate B']
])('in %s an address reads in the order of the country', (lang, text) => {
	speak(lang);
	expect(bind(Admin.Address()).text({ value: HOME })).toBe(text);
});

test('an address leaves its empty lines out, and one without a line is empty', () => {
	speak('de');
	const address = bind(Schema.NullOr(Admin.Address()));
	expect(address.text({ value: { ...HOME, line2: '', postalCode: '' } })).toBe(
		'Hafenstraße 12, Hamburg, Deutschland'
	);
	const blank = { street: '', line2: '', postalCode: '', city: '', country: '' };
	expect([blank, null].map((value) => address.text({ value }))).toEqual(['', '']);
});

const typed = (...pairs: ReadonlyArray<readonly [string, string]>) => JSON.stringify(pairs);

test.each([
	['nothing', '', []],
	[
		'spaces around a key and a value',
		typed([' color ', ' red ']),
		[{ key: 'color', value: 'red' }]
	],
	['a key twice', typed(['color', 'red'], ['color ', 'blue']), undefined],
	['a key without a value', typed(['color', ' ']), undefined],
	['a value without a key', typed(['', 'red']), undefined],
	[
		'keys that differ in their letters',
		typed(['a', '1'], ['A', '2']),
		[
			{ key: 'a', value: '1' },
			{ key: 'A', value: '2' }
		]
	]
])('a form that has %s reads it so', (_, draft, pairs) => {
	expect(bind(Admin.Entries({ most: 3 })).parse(draft)).toEqual(pairs);
});

test('entries read as keys with their values, and a draft gives the same entries back', () => {
	const entries = bind(Admin.Entries({ most: 3 }));
	const value = [
		{ key: 'color', value: 'red' },
		{ key: '"size"', value: 'L, XL' }
	];
	expect(entries.text({ value })).toBe('color: red, "size": L, XL');
	expect(entries.parse(entries.draft(value))).toEqual(value);
	expect(entries.draft([])).toBe('');
});
