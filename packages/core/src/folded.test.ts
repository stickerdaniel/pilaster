import { expect, test } from 'vitest';
import { folded, isFoundBy } from './folded.ts';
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
	['Ｗide ﬁn', 'wide fin'],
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
	['strasse', 'Große Straße', true],
	['grosse strasse', 'Große Straße', true],
	['Straße', 'Strasse 5', true],
	['oneills', 'O’Neill’s', true],
	['jean luc', 'Jean-Luc', true],
	['muller', 'Mueller', false]
])('a person who types %j among names and %j: found is %s', (typed, name, isFound) => {
	expect(isFoundBy(typed)(name)).toBe(isFound);
});

test('names stand in the order of their folded letters, and equal ones in one fixed order', () => {
	const names = ['zoo', 'Österreich', 'Muller', 'Ostern', 'Müller', 'Zebra', 'Ärzte', 'Arzt'];
	const expected = ['Arzt', 'Ärzte', 'Muller', 'Müller', 'Ostern', 'Österreich', 'Zebra', 'zoo'];
	expect(names.toSorted(inOrder)).toEqual(expected);
	expect(names.toReversed().toSorted(inOrder)).toEqual(expected);
});
