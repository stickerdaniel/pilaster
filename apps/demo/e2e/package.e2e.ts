import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { appendFile, cp, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { expect, test as base } from '@playwright/test';
import { PRODUCT_NAME } from '#repo/core/internal';
import { pack } from '../../../release/pack.ts';

const EXAMPLE = join(import.meta.dirname, '../../../examples/shop');
const DOCS = join(import.meta.dirname, '../../../docs');
const ABOUT = "	about: Schema.String.annotate({ admin: { kind: 'markdown' } }),\n";
const RAW = `https://raw.githubusercontent.com/stickerdaniel/${PRODUCT_NAME}/HEAD/.github/pictures/`;
const run = promisify(execFile);

const copyDocs = async (src: string) => {
	const example = ['session.ts', 'sign-in.ts', 'records.ts', 'shop.ts'];
	for (const page of await readdir(DOCS)) {
		const text = await readFile(join(DOCS, page), 'utf8');
		const blocks = [...text.matchAll(/^```ts (?!src\/)(\S+)\n(.*?)^```$/gms)];
		const files = new Set(blocks.map(([, file = '']) => file));
		const folder = join(src, page.replace('.md', ''));
		for (const file of example)
			if (blocks.length > 0 && !files.has(file)) await cp(join(src, file), join(folder, file));
		for (const [, file = '', code = ''] of blocks) await appendFile(join(folder, file), code);
	}
};

const freePort = async () => {
	const server = createServer().listen(0, '127.0.0.1');
	await once(server, 'listening');
	const { port } = server.address() as AddressInfo;
	server.close();
	return port;
};

const test = base.extend<{ folder: string }>({
	folder: async ({}, use) => {
		const folder = await mkdtemp(join(tmpdir(), 'shop-'));
		await use(folder);
		await rm(folder, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
	}
});

test('a project of its own installs the package, checks its types and those of the docs, builds, saves a record and signs out', async ({
	page,
	folder
}) => {
	test.slow();
	const started: ChildProcess[] = [];
	try {
		const shop = join(folder, 'shop');
		await cp(EXAMPLE, shop, { recursive: true, filter: (path) => !path.includes('node_modules') });
		const file = await pack(join(folder, 'package'));
		const readme = await readFile(join(folder, 'package/README.md'), 'utf8');
		const pictures = [...readme.matchAll(/src(?:set)?="([^"]+)/g)].map(([, source]) => source);
		expect(pictures.filter((source) => !source?.startsWith(RAW))).toEqual([]);
		const manifest = JSON.parse(await readFile(join(shop, 'package.json'), 'utf8'));
		manifest.dependencies[PRODUCT_NAME] = `file:${file}`;
		const storage = await readFile(join(DOCS, 'storage.md'), 'utf8');
		const [, packages = ''] = /^bun add (.+)$/m.exec(storage) ?? [];
		for (const [, name = '', version] of packages.matchAll(/(\S+)@(\S+)/g))
			manifest.dependencies[name] = version;
		const [deploy = ''] = /^bunx alchemy deploy .+$/m.exec(storage) ?? [];
		await writeFile(join(shop, 'package.json'), JSON.stringify(manifest));
		await copyDocs(join(shop, 'src'));
		const records = join(shop, 'src/shop.ts');
		const code = await readFile(records, 'utf8');
		await writeFile(records, code.replace('	state: ', `${ABOUT}	state: `));
		await run('bun', ['install'], { cwd: shop });
		const mistakes = (...options: readonly string[]) =>
			run('bunx', ['tsc', '--pretty', 'false', ...options], { cwd: shop }).then(
				() => [],
				({ stdout }: { readonly stdout: string }) =>
					stdout
						.split('\n')
						.filter((line) => line.startsWith('src/') || line.includes(`/${PRODUCT_NAME}/dist/`))
			);
		const checks = [
			mistakes('--skipLibCheck', 'false'),
			mistakes('--declaration'),
			run('bunx', ['vite', 'build'], { cwd: shop }),
			run('bash', ['-c', `${deploy} --help`], { cwd: shop })
		];
		await Promise.allSettled(checks);
		const found = await Promise.all(checks);
		expect(found.slice(0, 2)).toEqual([[], []]);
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
		const form = page.getByRole('main');
		await form.getByLabel('Name').fill('Enamel mug');
		await form.getByLabel('Price in €').fill('12.50');
		await form.getByRole('combobox', { name: 'State' }).click();
		await page.getByRole('option', { name: 'On sale' }).click();
		await form.getByRole('textbox', { name: 'About' }).pressSequentially('Blue, with a white rim');
		await form.getByRole('button', { name: 'Create product' }).click();
		const read = page.waitForRequest((request) => !!request.postData()?.includes('session'));
		await page.getByRole('link', { name: 'Enamel mug' }).click();
		await expect(form.getByText('Blue, with a white rim')).toBeVisible();
		const request = await read;
		const again = () => page.request.fetch(request).then((answer) => answer.text());
		expect(await again()).not.toContain('SessionEnded');
		await page.route('**/api/sign-out', (route) => route.fulfill({ status: 502 }), { times: 1 });
		await page.getByRole('link', { name: 'Sign out' }).click();
		await expect(signIn).toBeVisible();
		await expect.poll(again).toContain('SessionEnded');
	} finally {
		for (const process of started) process.kill();
	}
});
