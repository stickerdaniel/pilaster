import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { expect, test } from '@playwright/test';
import { PRODUCT_NAME } from '#repo/core/internal';
import { pack } from '../../../release/pack.ts';

const EXAMPLE = join(import.meta.dirname, '../../../examples/shop');
const run = promisify(execFile);

const freePort = async () => {
	const server = createServer().listen(0, '127.0.0.1');
	await once(server, 'listening');
	const { port } = server.address() as AddressInfo;
	server.close();
	return port;
};

test('a project of its own installs the package, checks its types, builds and saves a record', async ({
	page
}) => {
	test.setTimeout(120_000);
	const folder = await mkdtemp(join(tmpdir(), 'shop-'));
	const started: ChildProcess[] = [];
	try {
		const shop = join(folder, 'shop');
		const [file] = await Promise.all([
			pack(join(folder, 'package')),
			cp(EXAMPLE, shop, { recursive: true, filter: (path) => !path.includes('node_modules') })
		]);
		const manifest = JSON.parse(await readFile(join(shop, 'package.json'), 'utf8'));
		manifest.dependencies[PRODUCT_NAME] = `file:${file}`;
		await writeFile(join(shop, 'package.json'), JSON.stringify(manifest));
		await run('bun', ['install'], { cwd: shop });
		const [types] = await Promise.all([
			run('bunx', ['tsc', '--skipLibCheck', 'false'], { cwd: shop }).catch(
				({ stdout }: { readonly stdout: string }) => ({ stdout })
			),
			run('bunx', ['vite', 'build'], { cwd: shop })
		]);
		const wrong = types.stdout
			.split('\n')
			.filter((line) => line.startsWith('src/') || line.includes(`/${PRODUCT_NAME}/dist/`));
		expect(wrong).toEqual([]);
		const [api, web] = [await freePort(), await freePort()];
		const env = { ...process.env, PORT: String(api) };
		for (const command of [
			['node', 'src/server.ts'],
			[
				'node',
				'node_modules/vite/bin/vite.js',
				'preview',
				'--host',
				'127.0.0.1',
				'--port',
				`${web}`
			]
		] as const)
			started.push(spawn(command[0], command.slice(1), { cwd: shop, env, stdio: 'ignore' }));
		const answers = () =>
			fetch(`http://127.0.0.1:${web}/api/`).then(
				({ status }) => status < 500,
				() => false
			);
		await expect.poll(answers).toBe(true);
		await page.goto(`http://127.0.0.1:${web}`);
		const signIn = page.getByRole('button', { name: 'Sign in' });
		const [email, password] = [page.getByLabel('Email'), page.getByLabel('Password')];
		await email.evaluate((input: HTMLInputElement) => (input.value = 'ada@example.com'));
		await password.fill('babbage');
		await signIn.click();
		await expect(page.getByRole('alert')).toHaveText('The email or the password is wrong.');
		await expect(password).toBeFocused();
		await password.fill('lovelace');
		await password.press('Enter');
		await page.getByRole('button', { name: 'New product' }).first().click();
		const form = page.getByRole('dialog', { name: 'New product' });
		await form.getByLabel('Name').fill('Enamel mug');
		await form.getByLabel('Price in €').fill('12.50');
		await form.getByRole('combobox', { name: 'State' }).click();
		await page.getByRole('option', { name: 'On sale' }).click();
		await form.getByRole('button', { name: 'Create product' }).click();
		await expect(page.getByRole('link', { name: 'Enamel mug' })).toBeVisible();
	} finally {
		for (const process of started) process.kill();
		await rm(folder, { recursive: true, force: true });
	}
});
