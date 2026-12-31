import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect, test } from 'vitest';

const inside = (...path: readonly string[]) => join(import.meta.dirname, ...path);
const read = (...path: readonly string[]) => readFileSync(inside(...path), 'utf8');

const files = ['README.md', ...readdirSync(inside('docs')).map((page) => `docs/${page}`)];
const pages = files.map((page) => {
	const text = read(page);
	const blocks = [...text.matchAll(/^```ts(?: (\S+))?\n(.*?)^```$/gms)];
	return { page, text, blocks: blocks.map(([, file = '', code = '']) => ({ file, code })) };
});
const blocks = pages.flatMap(({ page, blocks }) => blocks.map((block) => ({ page, ...block })));
const shown = blocks.filter(({ file }) => file.startsWith('src/'));
const own = blocks.filter(({ file }) => !file.startsWith('src/'));

test('each line of code from an example is in the example', () => {
	expect(shown.length).toBeGreaterThan(0);
	for (const { page, file, code } of shown)
		expect(read('examples', page === 'docs/moving.md' ? 'moving' : 'shop', file)).toContain(code);
});

test('every other block names its file', () => {
	expect(own.filter(({ file }) => !file.endsWith('.ts'))).toEqual([]);
});

test('each link and each picture leads to a file', () => {
	const targets = pages.flatMap(({ page, text }) =>
		[...text.matchAll(/(?:\]\(|src(?:set)?=")(?!https?:)([^)"#]+)/g)].map(([, target = '']) =>
			join(dirname(page), target)
		)
	);
	expect(targets.filter((target) => !existsSync(inside(target)))).toEqual([]);
});
