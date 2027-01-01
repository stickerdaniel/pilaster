import { execFile, execFileSync } from 'node:child_process';
import { cp, glob, readFile, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { parseArgs, promisify } from 'node:util';
import manifest from './package.json' with { type: 'json' };

export const ROOT = join(import.meta.dirname, '..');
const RAW = manifest.repository.url.replace(
	/^git\+https:\/\/github\.com\/(.*)\.git$/,
	'https://raw.githubusercontent.com/$1/HEAD/'
);
const PARTS = ['core', 'components', 'fields', 'ui', 'source-domain'];
const LONGEST_MINUTES = 3;
const execute = promisify(execFile);

const run = (cwd: string, ...[command = '', ...args]: readonly string[]) =>
	execFileSync(command, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });

export const runWithin = (cwd: string, ...[command = '', ...args]: readonly string[]) =>
	execute(command, args, { cwd, timeout: LONGEST_MINUTES * 60_000, maxBuffer: 2 ** 26 }).catch(
		(failure: { readonly killed: boolean; readonly stdout: string }) => {
			if (!failure.killed) throw failure;
			const ran = [command, ...args].join(' ');
			throw new Error(`${ran} had no end after ${LONGEST_MINUTES} minutes\n${failure.stdout}`);
		}
	);

export const typeErrors = (cwd: string, ...options: readonly string[]) =>
	runWithin(cwd, 'bunx', 'tsc', '--pretty', 'false', ...options).then(
		() => [],
		(failure: Error & { readonly stdout?: string }) => {
			const errors = failure.stdout?.split('\n').filter((line) => /(^|: )error TS\d/.test(line));
			if (!errors?.length) throw failure;
			return errors;
		}
	);

const compile = (cwd: string, ...options: readonly string[]) =>
	execFileSync('bunx', ['tsc', ...options], { cwd, stdio: ['ignore', 'inherit', 'inherit'] });

const dependencies = async () => {
	const parts = await Promise.all(
		PARTS.map(async (part): Promise<{ dependencies: Record<string, string> }> =>
			JSON.parse(await readFile(join(ROOT, 'packages', part, 'package.json'), 'utf8'))
		)
	);
	return Object.fromEntries(
		parts
			.flatMap(({ dependencies }) => Object.entries(dependencies))
			.filter(
				([name, version]) =>
					!version.startsWith('workspace:') && !(name in manifest.peerDependencies)
			)
			.map(([name, version]) => [name, `^${version}`] as const)
			.sort()
	);
};

export const build = async (dist: string, ...options: readonly string[]) => {
	compile(ROOT, '-p', 'release/tsconfig.json', '--outDir', dist, ...options);
	for await (const file of glob('**/*.d.ts', { cwd: dist })) {
		const types = await readFile(join(dist, file), 'utf8');
		await writeFile(
			join(dist, file),
			types.replaceAll(`import("@${manifest.name}/`, 'import("#repo/')
		);
	}
};

export const pack = async (folder: string) => {
	const dist = join(folder, 'dist');
	await build(dist);
	for (const part of PARTS)
		await cp(join(ROOT, 'packages', part, 'src'), join(dist, part, 'src'), {
			recursive: true,
			filter: (path) => !path.endsWith('.ts') && basename(path) !== 'testing'
		});
	await cp(join(ROOT, 'LICENSE'), join(folder, 'LICENSE'));
	const readme = await readFile(join(ROOT, 'README.md'), 'utf8');
	await writeFile(join(folder, 'README.md'), readme.replaceAll(/(?<=src(set)?=")(?!https:)/g, RAW));
	await writeFile(
		join(folder, 'package.json'),
		JSON.stringify({ ...manifest, dependencies: await dependencies() }, null, '\t')
	);
	run(folder, 'bun', 'pm', 'pack', '--quiet');
	return join(folder, `${manifest.name}-${manifest.version}.tgz`);
};

if (import.meta.main) {
	const { values, positionals } = parseArgs({
		options: { help: { type: 'boolean', short: 'h' } },
		allowPositionals: true
	});
	console.log(
		values.help
			? 'bun release/pack.ts [folder] packs the library, into release/dist without a folder'
			: await pack(positionals[0] ?? join(ROOT, 'release', 'dist'))
	);
}
