import { cp, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { build, ROOT, typeErrors } from './pack.ts';

const OURS = /^(src\/|\.\.\/dist\/(?!.*TS2307))/;

const folder = await mkdtemp(join(ROOT, 'apps/demo/node_modules/.package-'));
try {
	await build(join(folder, 'dist'), '--emitDeclarationOnly');
	await cp(join(ROOT, 'release/package.json'), join(folder, 'package.json'));
	const found = await Promise.all(
		['shop', 'sales', 'moving'].map(async (example) => {
			const project = join(folder, example);
			await cp(join(ROOT, 'examples', example), project, {
				recursive: true,
				filter: (path) => !/node_modules|package\.json$/.test(path)
			});
			const errors = await Promise.all(
				[['--skipLibCheck', 'false'], ['--declaration']].map((options) =>
					typeErrors(project, ...options, '--noErrorTruncation')
				)
			);
			const ours = errors.flat().filter((error) => OURS.test(error));
			return [...new Set(ours)].map((error) => `${example}: ${error}`);
		})
	);
	if (found.flat().length > 0) {
		console.error(found.flat().join('\n'));
		process.exitCode = 1;
	}
} finally {
	await rm(folder, { recursive: true, force: true });
}
