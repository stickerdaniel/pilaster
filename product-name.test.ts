import { execFileSync } from 'node:child_process';
import { matchesGlob } from 'node:path';
import { expect, test } from 'vitest';
import { PRODUCT_NAME } from './packages/core/src/product-name.ts';

const HOLDERS = [
	'bun.lock',
	'package.json',
	'README.md',
	'CHANGELOG.md',
	'.github/workflows/{public-demo,random-walk,release}.yml',
	'{apps,packages}/*/package.json',
	'apps/public-demo/{tsconfig.json,deploy/*}',
	'docs/**',
	'examples/**',
	'release/package.json',
	'packages/core/src/product-name.ts'
];

test('only the constant, the manifests, the lockfile, the documentation and the examples contain the product name', () => {
	const files = execFileSync('git', ['grep', '-lzF', PRODUCT_NAME], {
		cwd: import.meta.dirname,
		encoding: 'utf8'
	})
		.split('\0')
		.filter(Boolean);

	expect(files.filter((file) => !HOLDERS.some((glob) => matchesGlob(file, glob)))).toEqual([]);
});
