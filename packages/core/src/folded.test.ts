import { expect, test } from 'vitest';
import { folded, isFoundBy, soughtIn, wholeFirst } from './folded.ts';
import { inOrder } from './reference-list.ts';

test.each([
	['Müller', 'muller'],
	['MU\u0308LLER', 'muller'],
	['Ärzte', 'arzte'],
	['Ångström', 'angstrom'],
	['Straße', 'strasse'],
	['STRAẞE', 'strasse'],
	['Æbleskiver på Færøerne', 'aebleskiver pa faeroerne'],
	['Œuvre', 'oeuvre'],
	['Łódź', 'lodz'],
	['Đặng Þór', 'dang thor'],
	['İstanbul Işık', 'istanbul isik'],
	['ΟΔΟΣ', 'οδοσ'],
	['\uFF37ide \uFB01n', 'wide fin'],
	['Bracket 10', 'bracket 10'],
	['が', 'が'],
	['か\u3099', 'が'],
	['हिन्दी', 'हिन्दी'],
	['한글', '한글'],
	['half \uD83D pair 🚀', 'half \uD83D pair 🚀']
])('%j folds to %j', (text, expected) => {
	expect(folded(text)).toBe(expected);
});

test('a folded text stays as it is when it is folded again, for every letter', () => {
	const changed = Array.from({ length: 0xffff }, (_, at) => `a${String.fromCharCode(at + 1)}a`)
		.map(folded)
		.filter((text) => folded(text) !== text);
	expect(changed).toEqual([]);
});

test.each([
	['Latin', 'a', '\u0315', '\u0300'],
	['Hebrew', 'א', '\u05c1', '\u05b0']
])('a text of 120,000 marks in %s takes no longer than a long text', (_, letter, high, low) => {
	const text = letter + high.repeat(60_000) + low.repeat(60_000);
	const started = performance.now();
	expect(folded(text)).toContain(folded(letter));
	expect(performance.now() - started).toBeLessThan(2000);
});

test.each(['\u0f73', '\u0f81', '\u3099', '\u05b0', '\u0315'])(
	'a letter with many marks of %j folds to the same text again',
	(mark) => {
		for (const count of [29, 30, 31, 100]) {
			const text = folded(`か${mark.repeat(count)}`);
			expect(folded(text)).toBe(text);
		}
	}
);

test.each([
	['muller nook', ['Muller Nook', 'Müller Nook', 'Muller Nook 2']],
	[' MÜLLER NOOK ', ['Müller Nook', 'Muller Nook', 'Muller Nook 2']],
	['nook', ['Müller Nook', 'Muller Nook', 'Muller Nook 2']]
])('a person who types %j is offered %j', (typed, expected) => {
	const offered = ['Müller Nook', 'Muller Nook', 'Muller Nook 2'].map((label) => ({ label }));
	expect(offered.sort(wholeFirst(typed)).map(({ label }) => label)).toEqual(expected);
});

test.each([
	['strasse', 'Große Straße', true],
	['grosse strasse', 'Große Straße', true],
	['Straße', 'Strasse 5', true],
	['oneills', 'O’Neill’s', true],
	['jean luc', 'Jean-Luc', true],
	['muller', 'Mueller', false],
	['ashdown arlo', 'Arlo Ashdown', true],
	['neill o', 'O’Neill’s', true],
	['ashdown bea', 'Arlo Ashdown', false]
])('a person who types %j among names and %j: found is %s', (typed, name, isFound) => {
	expect(isFoundBy(typed)(name)).toBe(isFound);
});

test.each([
	['  Ärzte  in\tÅlesund ', ['arzte', 'in', 'alesund']],
	['Straße strasse', ['strasse']],
	['"new york" -old', ['"new', 'york"', '-old']],
	['', ['']],
	['1 2 3 4 5 6 7 8 1', ['1', '2', '3', '4', '5', '6', '7', '8']],
	['1 2 3 4 5 6 7 8 9', ['1 2 3 4 5 6 7 8 9']]
])('a search for %j looks for %j', (typed, words) => {
	expect(soughtIn(typed)).toEqual(words);
});

test('names stand in the order of their folded letters, and equal ones in one fixed order', () => {
	const names = ['zoo', 'Österreich', 'Muller', 'Ostern', 'Müller', 'Zebra', 'Ärzte', 'Arzt'];
	const expected = ['Arzt', 'Ärzte', 'Muller', 'Müller', 'Ostern', 'Österreich', 'Zebra', 'zoo'];
	expect(names.toSorted(inOrder)).toEqual(expected);
	expect(names.toReversed().toSorted(inOrder)).toEqual(expected);
});
