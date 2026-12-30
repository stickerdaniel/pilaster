import { cp, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { build, ROOT, typeErrors } from './pack.ts';

const isInPackage = (error: string) => error.startsWith('../dist/') && !error.includes('TS2307');

const folder = await mkdtemp(join(ROOT, 'apps/demo/node_modules/.package-'));
try {
	await build(join(folder, 'dist'), '--emitDeclarationOnly');
	await cp(join(ROOT, 'release/package.json'), join(folder, 'package.json'));
	const found = await Promise.all(
		['shop', 'sales'].map(async (example) => {
			const project = join(folder, example);
			await cp(join(ROOT, 'examples', example), project, {
				recursive: true,
				filter: (path) => !/node_modules|package\.json$/.test(path)
			});
			const own = await typeErrors(project, '--declaration', '--noErrorTruncation');
			const strict = await typeErrors(project, '--skipLibCheck', 'false');
			return [...own, ...strict.filter(isInPackage)].map((error) => `${example}: ${error}`);
		})
	);
	if (found.flat().length > 0) {
		console.error(found.flat().join('\n'));
		process.exitCode = 1;
	}
} finally {
	await rm(folder, { recursive: true, force: true });
}
