import * as Effect from 'effect/Effect';
import { afterEach, expect, test, vi } from 'vitest';
import { linesOf, MOST_ROWS, opened, whyRefused } from './opened.ts';

const fileOf = (text: string | Uint8Array<ArrayBuffer>, name = 'goods.csv') =>
	new File([text], name);
const read = (file: File, resource = 'Goods') => Effect.runPromise(opened(file, resource));
const refused = (file: File) =>
	Effect.runPromise(
		opened(file, 'Goods').pipe(
			Effect.flatMap((found) => linesOf(found, ',')),
			Effect.flip,
			Effect.map(({ reason }) => reason)
		)
	);

const headsOf = (count: number) => Array.from({ length: count }, (_, at) => `c${at}`).join(',');

test.each([
	['nothing', '', 'It is empty.'],
	['blank lines', ' \n\n', 'It is empty.'],
	['headings alone', 'Name,Price\n', 'It has headings and no rows.'],
	[
		'an open quote',
		'Name\n1\n"2\n3\n',
		'A quote opens in line 3 and never closes. Close it and save the file again.'
	],
	[
		'101 columns',
		`${headsOf(101)}\n1\n`,
		'It has 101 columns, and an import takes 100. Take out those that you do not need.'
	],
	[
		'one row too many',
		`Name\n${'x\n'.repeat(MOST_ROWS + 1)}`,
		'It has more than 50,000 rows. Divide it into several files.'
	]
])('a file with %s is refused with its reason', async (_, text, reason) => {
	expect(await refused(fileOf(text))).toBe(reason);
});

test('a spreadsheet file is known by its first bytes and by its name', async () => {
	const told = 'It is a spreadsheet file. Save it as CSV in your spreadsheet and choose that.';
	expect(await refused(fileOf(new Uint8Array([0x50, 0x4b, 3, 4, 20])))).toBe(told);
	expect(await refused(fileOf(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0])))).toBe(told);
	expect(whyRefused({ name: 'Goods.XLSX' }, 'It is no CSV.')).toBe(told);
	expect(whyRefused({ name: 'goods.txt' }, 'It is no CSV.')).toBe('It is no CSV.');
});

afterEach(() => vi.unstubAllGlobals());

test('a page without https says so in place of a hash that never comes', async () => {
	vi.stubGlobal('crypto', {});
	expect(await refused(fileOf('Name\nMug\n'))).toBe(
		'Files are read over https alone. Open this page with https:// and choose the file again.'
	);
});

test('50,000 rows and 100 columns are taken', async () => {
	const found = await read(fileOf(`Name\n${'x\n'.repeat(MOST_ROWS)}`));
	const { rows } = await Effect.runPromise(linesOf(found, ','));
	expect(rows).toHaveLength(MOST_ROWS);
	expect(rows.at(-1)).toEqual({ line: MOST_ROWS + 1, cells: ['x'] });
	const wide = await read(fileOf(`${headsOf(100)}\n1\n`));
	expect((await Effect.runPromise(linesOf(wide, ','))).heads).toHaveLength(100);
});

test('the same file is known again under each name, for its own list alone', async () => {
	const [first, renamed, other, elsewhere] = await Promise.all([
		read(fileOf('Name\nMug\n')),
		read(fileOf('Name\nMug\n', 'copy.csv')),
		read(fileOf('Name\nCup\n')),
		read(fileOf('Name\nMug\n'), 'Labels')
	]);
	expect(renamed.key).toBe(first.key);
	expect(new Set([first.key, other.key, elsewhere.key]).size).toBe(3);
});
