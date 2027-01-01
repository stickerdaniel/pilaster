import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, onTestFinished, test } from 'vitest';

const packWith = (option: string) => {
	const cwd = mkdtempSync(join(tmpdir(), 'pack-'));
	onTestFinished(() => rmSync(cwd, { recursive: true }));
	const { status, stdout } = spawnSync('node', [join(import.meta.dirname, 'pack.ts'), option], {
		cwd,
		encoding: 'utf8'
	});
	return { status, stdout, files: readdirSync(cwd) };
};

test('--help names the folder and packs nothing', () => {
	const { status, stdout, files } = packWith('--help');
	expect(status).toBe(0);
	expect(stdout).toContain('[folder]');
	expect(files).toEqual([]);
});

test('an unknown option packs nothing', () => {
	const { status, files } = packWith('--hepl');
	expect(status).not.toBe(0);
	expect(files).toEqual([]);
});
