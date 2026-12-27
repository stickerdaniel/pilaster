import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, expect, test } from 'vitest';
import { compile } from './apps/demo/src/testing/compile.ts';
import { PRODUCT_NAME } from './packages/core/src/product-name.ts';
import manifest from './release/package.json' with { type: 'json' };

const DOCS = join(import.meta.dirname, 'docs');
const EXAMPLE = join(import.meta.dirname, 'examples/shop');

const read = (...path: readonly string[]) => readFileSync(join(...path), 'utf8');

const partOf = (entry: string) => /dist\/([^/]+)\/src\/(\w+)/.exec(entry)?.slice(1) ?? [];

const inRepository = (code: string) =>
	Object.entries(manifest.exports)
		.filter(([, entry]) => entry.endsWith('.js'))
		.reduce((code, [name, entry]) => {
			const [part, file] = partOf(entry);
			const inner = `#repo/${part}${file === 'index' ? '' : `/${file}`}`;
			return code.replaceAll(`'${PRODUCT_NAME}${name.slice(1)}'`, `'${inner}'`);
		}, code);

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

const context = ['session', 'records', 'shop'].map(
	(name) => [name, inRepository(read(EXAMPLE, 'src', `${name}.ts`))] as const
);

let mistakes: ReturnType<typeof compile>;
beforeAll(() => {
	const files = pages.flatMap(({ page }) => {
		const code = own.filter((block) => block.page === page);
		const names = new Set(code.map(({ file }) => file.replace(/\.ts$/, '')));
		const written = [...names].map((name) => {
			const parts = code.filter(({ file }) => file === `${name}.ts`);
			return [name, inRepository(parts.map((part) => part.code).join('\n'))] as const;
		});
		const used = written.length > 0 ? new Map([...context, ...written]) : [];
		const nameOf = (name: string) => `docs-${page.replace('.md', '')}-${name}`;
		return [...used].map(
			([name, code]) =>
				[
					nameOf(name),
					code.replace(/'\.\/(.+)\.ts'/g, (_, file) => `'./${nameOf(file)}.ts'`)
				] as const
		);
	});
	mistakes = compile(Object.fromEntries(files));
}, 120_000);

test('each line of code from the example is in the example', () => {
	expect(shown.length).toBeGreaterThan(0);
	for (const { file, code } of shown) expect(read(EXAMPLE, file)).toContain(code);
});

test('every other block names its file, and the blocks of a page pass the type check', () => {
	expect(own.filter(({ file }) => !file.endsWith('.ts'))).toEqual([]);
	expect([...mistakes].filter(([, found]) => found.length > 0)).toEqual([]);
});

test('each link between the pages leads to a file', () => {
	const files = readdirSync(DOCS);
	const links = pages.flatMap(({ text }) =>
		[...text.matchAll(/\]\((?!https?:|\.\.\/)([^)#]+)/g)].map(([, link]) => link)
	);
	expect(links.filter((link) => !files.includes(link ?? ''))).toEqual([]);
});
