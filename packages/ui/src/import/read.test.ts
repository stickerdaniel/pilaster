import { expect, test } from 'vitest';
import { cell, unguarded } from '#repo/core/internal';
import { linesIn, signsIn, textIn } from './read.ts';

const bytes = (text: string) => new TextEncoder().encode(text);
const cellsIn = (text: string, sign: string) =>
	linesIn(text, sign).lines.map(({ cells }) => cells.map(unguarded));

const TYPED = [
	'+49 30 1234567',
	'-5',
	'- nothing',
	'=1+1',
	'+49 30 =1+1',
	'\t=1+1',
	'＝1+1',
	'x","=1+1',
	'x;=1+1',
	'Lamp, "big"',
	'two\nlines',
	"it's",
	"'=1+1",
	'',
	' spaced '
];

test.each([',', ';'])('the cells of an export with "%s" come back as they were', (sign) => {
	const rows = TYPED.map((text, at) => [String(at), text]);
	const file = rows.map((row) => `${row.map(cell).join(sign)}\r\n`).join('');
	const { text, encoding } = textIn(bytes(`\uFEFF${file}`));
	expect(encoding).toBe('utf-8');
	expect(cellsIn(text, sign)).toEqual(rows);
});

test('20,000 random tables come back as they were', () => {
	const letters = [..."aü\",;\n='' \t7-+|@\0", '\r\n'];
	let seed = 5;
	const random = (below: number) => (seed = (seed * 48271) % 2147483647) % below;
	const list = <A>(length: number, make: () => A) => Array.from({ length }, make);
	const word = () => list(random(6), () => letters[random(letters.length)]).join('');
	for (const sign of [',', ';'])
		for (let round = 0; round < 10_000; round += 1) {
			const rows = list(1 + random(4), () => list(3, word));
			const text = rows.map((row) => row.map(cell).join(sign)).join('\r\n');
			const back = cellsIn(text, sign);
			if (JSON.stringify(back) !== JSON.stringify(rows)) expect(back).toEqual(rows);
		}
});

const numbersOf = (text: string) => linesIn(text, ',').lines.map(({ line }) => line);

test.each([
	['line breaks in a cell', 'a,b\n"1\n2",x\n3,y\n', [1, 2, 4]],
	['line breaks of Windows', 'a,b\r\n"1\r\n2",x\r\n3,y\r\n', [1, 2, 4]],
	['line breaks of an old Mac', 'a,b\r"1\r2",x\r3,y\r', [1, 2, 4]],
	['empty lines', 'a,b\n\n1,x\n\n', [1, 3]],
	['a row of a spreadsheet with nothing in it', 'a,b\n,\n1,x\n,\n', [1, 3]],
	['a last line without a line break', 'a,b\n1,x', [1, 2]]
])('each row has the number of its line in the file: %s', (_, text, lines) => {
	expect(numbersOf(text)).toEqual(lines);
});

test('a row whose cells were written empty stays a row', () => {
	expect(cellsIn('a,b\n"",""\n', ',')).toEqual([
		['a', 'b'],
		['', '']
	]);
});

test('a quote that never closes names its line', () => {
	expect(linesIn('a,b\n1,x\n"2,y\n3,z\n', ',').open).toBe(3);
	expect(linesIn('a,b\n"1\n2","x\n3,z\n', ',').open).toBe(3);
	expect(linesIn('a,b\n1,"x"\n', ',').open).toBeUndefined();
});

test.each([
	['comma', 'name,price\nMug,"1,5"\nCup,2\n', [',']],
	['semicolon beside decimal commas', 'name;price\nMug;1,5\nCup;2,25\n', [';']],
	['tab', 'name\tprice\nMug, big\t1,5\n', ['\t']],
	['two that fit', 'name;price, net\nMug;1,5\n', [',', ';']]
])('the sign between the columns is found: %s', (_, text, signs) => {
	expect(signsIn(text)).toEqual(signs);
});

test('a file with one column keeps the commas in its texts', () => {
	const text = 'name\nMug, big\nCup\n';
	const [sign = ',', ...others] = signsIn(text);
	expect(others).toEqual([]);
	expect(cellsIn(text, sign)).toEqual([['name'], ['Mug, big'], ['Cup']]);
});

test.each([
	['windows-1252', [0x4d, 0xfc, 0x6c, 0x6c, 0x65, 0x72, 0x20, 0x80], 'Müller €'],
	['utf-16le', [0xff, 0xfe, 0x4d, 0, 0xfc, 0], 'Mü'],
	['utf-16be', [0xfe, 0xff, 0, 0x4d, 0, 0xfc], 'Mü'],
	['utf-8', [0x4d, 0xc3, 0xbc], 'Mü']
])('a file in %s has its umlauts', (encoding, given, text) => {
	expect(textIn(new Uint8Array(given))).toEqual({ text, encoding });
});
