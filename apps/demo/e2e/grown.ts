import { execFileSync } from 'node:child_process';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { build, minify, type Rolldown } from 'vite';

type Part = {
	readonly file: string;
	readonly name: string;
	readonly code: string | Uint8Array | Promise<string>;
};

const REPO = join(import.meta.dirname, '../../..');

const git = (...args: readonly string[]) =>
	execFileSync('git', args, { cwd: REPO, stdio: 'pipe', maxBuffer: Infinity });

const kBOf = (content: string | Uint8Array) => gzipSync(content).length / 1000;

const modulesOf = async (repo: string, outDir: string) => {
	const root = join(repo, 'apps/demo');
	const { output } = (await build({
		root,
		logLevel: 'error',
		build: { outDir, emptyOutDir: true, rolldownOptions: { input: join(root, 'index.html') } }
	})) as Rolldown.RolldownOutput;
	const modules = output.flatMap((file): readonly Part[] =>
		file.type === 'asset'
			? [{ file: file.fileName, name: file.names[0] ?? file.fileName, code: file.source }]
			: Object.entries(file.modules).map(([id, { code }]) => ({
					file: file.fileName,
					name: id.replace(`${repo}/`, '').replace(/^.*node_modules\//, ''),
					code: minify('module.js', code ?? '').then((small) => small.code)
				}))
	);
	return Promise.all(
		modules.map(async ({ file, name, code }) => ({ file: `/${file}`, name, kB: kBOf(await code) }))
	);
};

const mergeBase = () => {
	try {
		return `${git('merge-base', 'HEAD', 'origin/main')}`.trim();
	} catch {
		return undefined;
	}
};

export const whatGrew = async (
	loaded: readonly string[],
	loadedFrom: (dist: string) => Promise<readonly string[]>
) => {
	const base = mergeBase();
	if (!base)
		return 'The merge base with origin/main is not in this checkout, so the modules that grew are unknown.';
	const folder = await realpath(await mkdtemp(join(tmpdir(), 'before-')));
	try {
		execFileSync('tar', ['-x', '-C', folder], { input: git('archive', base) });
		execFileSync('bun', ['install', '--frozen-lockfile', '--ignore-scripts'], {
			cwd: folder,
			stdio: 'pipe'
		});
		const dist = join(folder, 'dist');
		const now = await modulesOf(REPO, join(folder, 'now'));
		const before = new Map((await modulesOf(folder, dist)).map((was) => [was.name, was]));
		const first = await loadedFrom(dist);
		const grown = now
			.filter(({ file }) => loaded.includes(file))
			.map(({ name, kB }) => {
				const was = before.get(name);
				const isMoved = was !== undefined && !first.includes(was.file);
				return { name, kB, was: was?.kB ?? 0, isMoved, more: isMoved ? kB : kB - (was?.kB ?? 0) };
			})
			.filter(({ more }) => more >= 0.05)
			.sort((a, b) => b.more - a.more);
		return [
			`Modules that grew or load earlier since ${base.slice(0, 7)}, each packed alone:`,
			...grown.map(
				({ name, kB, was, isMoved }) =>
					`${was.toFixed(1)} → ${kB.toFixed(1)} kB ${name}${isMoved ? ', from a file that loaded later' : ''}`
			)
		].join('\n');
	} catch (error) {
		return `The modules that grew are unknown: ${error}`;
	} finally {
		await rm(folder, { recursive: true, force: true });
	}
};
