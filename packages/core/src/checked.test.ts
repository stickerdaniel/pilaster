import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { expect, test } from 'vitest';

const DECLARES = `const { Choice } = await import(${JSON.stringify(new URL('index.ts', import.meta.url))}); Choice({});`;

const declaredWith = (...conditions: readonly string[]) =>
	promisify(execFile)('node', [
		...conditions.map((condition) => `--conditions=${condition}`),
		'--input-type=module',
		'--eval',
		DECLARES
	]).then(
		() => 'declared',
		({ stderr }: { readonly stderr: string }) =>
			/A choice needs at least one value with its label/.exec(stderr)?.[0] ?? stderr
	);

test.each([
	['a server', []],
	['a server in production', ['production']],
	['a page in development', ['browser', 'development']],
	['a bundler without a mode', ['browser']],
	['a worker in production', ['workerd', 'worker', 'browser', 'production']]
])('%s refuses a wrong declaration', async (_, conditions) => {
	expect(await declaredWith(...conditions)).toBe(
		'A choice needs at least one value with its label'
	);
});

test('a page in production leaves the check of a declaration out', async () => {
	expect(await declaredWith('browser', 'production')).toBe('declared');
});
