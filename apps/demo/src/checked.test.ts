import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { expect, test } from 'vitest';

const MISTAKE = 'A choice needs at least one value with its label';
const DECLARES = "const { Choice } = await import('#repo/core'); Choice({});";

const declaredWith = (conditions: readonly string[]) =>
	promisify(execFile)(
		'node',
		[
			...conditions.map((condition) => `--conditions=${condition}`),
			'--input-type=module',
			'--eval',
			DECLARES
		],
		{ cwd: join(import.meta.dirname, '..') }
	).then(
		() => 'declared',
		({ stderr }: { readonly stderr: string }) => (stderr.includes(MISTAKE) ? MISTAKE : stderr)
	);

test.each([
	['a server', []],
	['a server in production', ['production']],
	['a page in development', ['browser', 'development']],
	['a page of a bundler without a mode', ['browser']],
	['a worker in production', ['workerd', 'worker', 'browser', 'production']]
])('%s refuses a wrong declaration', async (_, conditions) => {
	expect(await declaredWith(conditions)).toBe(MISTAKE);
});

test('a page in production leaves the check of a declaration out', async () => {
	expect(await declaredWith(['browser', 'production'])).toBe('declared');
});
