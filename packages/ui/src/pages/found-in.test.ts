import { expect, test } from 'vitest';
import { foundIn, partsIn } from './found-in.ts';

test.each([
	['Jonas Müller', 'muller', ['Jonas ', 'Müller', '']],
	['Jonas Muller', 'müll', ['Jonas ', 'Mull', 'er']],
	['Große Straße 5', 'strasse', ['Große ', 'Straße', ' 5']],
	['Große Straße 5', 'asse', ['Große Str', 'aße', ' 5']],
	['Große Straße 5', 's', ['Gro', 'ß', 'e Straße 5']],
	['Große Straße 5', '5', ['Große Straße ', '5', '']],
	['Ærø Fähre', 'fahre', ['Ærø ', 'Fähre', '']],
	['Æsir', 'a', ['', 'Æ', 'sir']],
	['Mu\u0308ller', 'mu', ['', 'Mu\u0308', 'ller']],
	['Mu\u0308ller', 'll', ['Mu\u0308', 'll', 'er']],
	['🚀 Łódź 🚀', 'lodz', ['🚀 ', 'Łódź', ' 🚀']],
	['Anna Anna', 'anna', ['', 'Anna', ' Anna']]
])('in %j a person who typed %j sees %j', (text, typed, parts) => {
	expect(foundIn(text, typed)).toEqual(parts);
});

test.each([
	['Müller', 'mueller'],
	['Müller', ''],
	['', 'a']
])('in %j nothing is marked for %j', (text, typed) => {
	expect(foundIn(text, typed)).toBeUndefined();
});

test.each([
	['Arlo Ashdown', 'ashdown arlo', '[Arlo] [Ashdown]'],
	['Arlo Ashdown', 'arlo ash', '[Arlo Ash]down'],
	['Große Straße', 'strasse x gross', '[Groß]e [Straße]'],
	['Anna Ann', 'ann anna', '[Anna] Ann'],
	['abcd', 'bcd abc', '[abcd]'],
	['Birch', 'oak', 'Birch'],
	['Birch', '', 'Birch']
])('in %j a person who typed %j sees %j', (text, typed, expected) => {
	const parts = partsIn(text, typed);
	const seen = parts.map((part) => (part.isFound ? `[${part.text}]` : part.text)).join('');
	expect(seen.replaceAll('][', '')).toBe(expected);
});
