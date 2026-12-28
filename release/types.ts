import { cp, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { build, compile, ROOT } from './pack.ts';

const folder = await mkdtemp(join(ROOT, 'apps/demo/node_modules/.package-'));
try {
	await build(join(folder, 'dist'), '--emitDeclarationOnly');
	await cp(join(ROOT, 'release/package.json'), join(folder, 'package.json'));
	await cp(join(ROOT, 'examples/shop'), join(folder, 'shop'), {
		recursive: true,
		filter: (path) => !/node_modules|package\.json$/.test(path)
	});
	compile(join(folder, 'shop'), '--noErrorTruncation');
} finally {
	await rm(folder, { recursive: true, force: true });
}
