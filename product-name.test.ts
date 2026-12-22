import { execFileSync } from 'node:child_process';
import { matchesGlob } from 'node:path';
import { expect, test } from 'vitest';
import { PRODUCT_NAME } from './packages/core/src/product-name.ts';

const HOLDERS = [
	'bun.lock',
	'package.json',
	'{apps,packages}/*/package.json',
	'packages/core/src/product-name.ts'
];

test('only the constant, the manifests and the lockfile contain the product name', () => {
	const files = execFileSync('git', ['grep', '-lzF', PRODUCT_NAME], {
		cwd: import.meta.dirname,
		encoding: 'utf8'
	})
		.split('\0')
		.filter(Boolean);

	expect(files.filter((file) => !HOLDERS.some((glob) => matchesGlob(file, glob)))).toEqual([]);
});
