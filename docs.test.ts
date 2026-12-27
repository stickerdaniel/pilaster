import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';

const DOCS = join(import.meta.dirname, 'docs');
const EXAMPLE = join(import.meta.dirname, 'examples/shop');

const read = (...path: readonly string[]) => readFileSync(join(...path), 'utf8');

const pages = readdirSync(DOCS).map((page) => ({
	page,
	text: read(DOCS, page),
	blocks: [...read(DOCS, page).matchAll(/^```ts(?: (\S+))?\n(.*?)^```$/gms)].map(
		([, file = '', code = '']) => ({ file, code })
	)
}));
const blocks = pages.flatMap(({ page, blocks }) => blocks.map((block) => ({ page, ...block })));
const shown = blocks.filter(({ file }) => file.startsWith('src/'));
const own = blocks.filter(({ file }) => !file.startsWith('src/'));

test('each line of code from the example is in the example', () => {
	expect(shown.length).toBeGreaterThan(0);
	for (const { file, code } of shown) expect(read(EXAMPLE, file)).toContain(code);
});

test('every other block names its file', () => {
	expect(own.filter(({ file }) => !file.endsWith('.ts'))).toEqual([]);
});

test('each link between the pages leads to a file', () => {
	const files = readdirSync(DOCS);
	const links = pages.flatMap(({ text }) =>
		[...text.matchAll(/\]\((?!https?:|\.\.\/)([^)#]+)/g)].map(([, link]) => link)
	);
	expect(links.filter((link) => !files.includes(link ?? ''))).toEqual([]);
});
