import { expect, test } from 'vitest';
import { cell, unguarded } from './internal.ts';

test.each([
	['=1+1', `"'=1+1"`],
	['-5', `"'-5"`],
	['@cmd', `"'@cmd"`],
	['+49 30 =1+1', `"'+49 30 =1+1"`],
	['＝1+2', `"'＝1+2"`],
	['\t=1+1', `"'\t=1+1"`],
	['\0=1+1', `"'\0=1+1"`],
	["\0'=1+1", `"'\0'=1+1"`],
	["'=1+1", `"''=1+1"`],
	["''-5", `"'''-5"`],
	[
		'=HYPERLINK("http://example.invalid","Mug")',
		`"'=HYPERLINK(""http://example.invalid"",""Mug"")"`
	]
])('the text %j cannot run as a formula', (text, written) => {
	expect(cell(text)).toBe(written);
});

test.each([
	['+49 (0)30 1234567', '"+49 (0)30 1234567"'],
	["'s-Hertogenbosch", `"'s-Hertogenbosch"`],
	["it's", `"it's"`],
	['Tube 6", steel', '"Tube 6"", steel"'],
	[-5, '"-5"'],
	[1250.5, '"1250.5"'],
	[true, '"true"'],
	[null, '""'],
	[undefined, '""']
])('%j stays as it was typed', (value, written) => {
	expect(cell(value)).toBe(written);
});

test.each(['=1', "'=1", "''=1", '\0=1', "'\0=1", "'s-Hertogenbosch", "'", ''])(
	'the text %j comes back without the guard',
	(text) => {
		expect(unguarded(cell(text).slice(1, -1))).toBe(text);
	}
);
