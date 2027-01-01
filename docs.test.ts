import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect, test } from 'vitest';

const inside = (...path: readonly string[]) => join(import.meta.dirname, ...path);
const read = (...path: readonly string[]) => readFileSync(inside(...path), 'utf8');

const BLOCK = /^```(\S*)(?: (\S+))?\n(.*?)^```$/gms;
const WITHOUT_TYPES = ['sh', 'sql', 'css', 'json', 'http'];

const idsIn = (text: string) => {
	const times = new Map<string, number>();
	for (const [, heading = ''] of text.replaceAll(BLOCK, '').matchAll(/^#{1,6} (.+)$/gm)) {
		const id = heading
			.replaceAll(/\[([^\]]*)\]\([^)]*\)/g, '$1')
			.toLowerCase()
			.replaceAll(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, '')
			.replaceAll(' ', '-');
		let own = id;
		for (let time = times.get(id) ?? 0; times.has(own); times.set(id, time))
			own = `${id}-${++time}`;
		times.set(own, 0);
	}
	return [...times.keys()];
};

const files = ['README.md', ...readdirSync(inside('docs')).map((page) => `docs/${page}`)];
const pages = files.map((page) => {
	const text = read(page);
	const blocks = [...text.matchAll(BLOCK)].map(([, language = '', file = '', code = '']) => ({
		language,
		file,
		code
	}));
	return { page, text, blocks, ids: idsIn(text) };
});
const blocks = pages.flatMap(({ page, blocks }) => blocks.map((block) => ({ page, ...block })));
const shown = blocks.filter(({ file }) => file.startsWith('src/'));
const own = blocks.filter(({ file }) => !file.startsWith('src/'));

test('each line of code from an example is in the example', () => {
	expect(shown.length).toBeGreaterThan(0);
	for (const { page, file, code } of shown)
		expect(read('examples', page === 'docs/moving.md' ? 'moving' : 'shop', file)).toContain(code);
});

test('every other block names its file, so the test of the package checks its types', () => {
	const typed = own.filter(({ language }) => !WITHOUT_TYPES.includes(language));
	expect(typed.filter(({ language, file }) => language !== 'ts' || !file.endsWith('.ts'))).toEqual(
		[]
	);
	const rest = pages.map(({ page, text }) => ({ page, text: text.replaceAll(BLOCK, '') }));
	expect(rest.filter(({ text }) => /^\s*(```|~~~)/m.test(text))).toEqual([]);
});

test('each block of JSON can be read', () => {
	for (const { code } of blocks.filter(({ language }) => language === 'json'))
		expect(() => JSON.parse(code)).not.toThrow();
});

test('each start page has the script that the policy of the docs allows', () => {
	const [policy = ''] = blocks
		.filter(({ language }) => language === 'http')
		.map(({ code }) => code);
	const allowed = [...policy.matchAll(/'(sha256-[^']+)'/g)].map(([, hash]) => hash);
	for (const start of ['apps/demo', 'examples/sales', 'examples/shop']) {
		const own = [...read(start, 'index.html').matchAll(/<script>(.*?)<\/script>/gs)];
		const hashes = own.map(
			([, code = '']) => `sha256-${createHash('sha256').update(code).digest('base64')}`
		);
		expect(hashes, start).toEqual(allowed);
	}
});

test('a heading has the id that GitHub gives it', () => {
	const text = [
		'# The `when` of an action, and `Admin.NewId`',
		'## Options',
		'```sh',
		'# Options',
		'```',
		'## [Options](fields.md)',
		"### What's in snake_case?",
		'## Options'
	].join('\n');
	expect(idsIn(text)).toEqual([
		'the-when-of-an-action-and-adminnewid',
		'options',
		'options-1',
		'whats-in-snake_case',
		'options-2'
	]);
});

test('each link and each picture leads to a file, and to a heading that is there', () => {
	const headings = new Map(pages.map(({ page, ids }) => [page, ids]));
	const wrong = pages.flatMap(({ page, text }) =>
		[...text.matchAll(/(?:\]\(|src(?:set)?=")(?!https?:)([^)"#]*)(?:#([^)"]*))?/g)].flatMap(
			([, path = '', id]) => {
				const target = path ? join(dirname(page), path) : page;
				const holds =
					existsSync(inside(target)) && (id === undefined || headings.get(target)?.includes(id));
				return holds ? [] : [`${page}: ${path}${id === undefined ? '' : `#${id}`}`];
			}
		)
	);
	expect(wrong).toEqual([]);
});
