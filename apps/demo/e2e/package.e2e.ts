import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { appendFile, cp, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { expect } from '@playwright/test';
import { PRODUCT_NAME } from '#repo/core/internal';
import { pack, runWithin, typeErrors } from '../../../release/pack.ts';
import { testOnRealDay } from './day.ts';
import { signOut } from './demo.ts';
import { underPolicyOfDocs } from './policy.ts';

const EXAMPLE = join(import.meta.dirname, '../../../examples/shop');
const DOCS = join(import.meta.dirname, '../../../docs');
const ABOUT = "	about: Schema.String.annotate({ admin: { kind: 'markdown' } }),\n";
const RAW = `https://raw.githubusercontent.com/stickerdaniel/${PRODUCT_NAME}/HEAD/.github/pictures/`;

const copyDocs = async (src: string) => {
	const example = ['session.ts', 'session-store.ts', 'sign-in.ts', 'records.ts', 'shop.ts'];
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

const NEEDS_ID = 'The field id is the key of the record';
const UNNAMED = `import * as Schema from 'effect/Schema';
import { Records } from './records.ts';
import { SignedIn } from './session.ts';

Records.Aggregate('Unnamed', {
	schema: Schema.Struct({ name: Schema.String }),
	right: SignedIn
} as never);
`;

const freePort = async () => {
	const server = createServer().listen(0, '127.0.0.1');
	await once(server, 'listening');
	const { port } = server.address() as AddressInfo;
	server.close();
	return port;
};

const test = testOnRealDay.extend<{ folder: string }>({
	folder: async ({}, use) => {
		const folder = await mkdtemp(join(tmpdir(), 'shop-'));
		await use(folder);
		await rm(folder, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
	}
});

test('a project of its own installs the package, checks its types and those of the docs, builds, and under the policy of the docs saves a record and signs out', async ({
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
		await runWithin(shop, 'bun', 'install');
		const mistakes = async (...options: readonly string[]) =>
			(await typeErrors(shop, ...options)).filter(
				(line) => line.startsWith('src/') || line.includes(`/${PRODUCT_NAME}/dist/`)
			);
		const checks = [
			mistakes('--skipLibCheck', 'false'),
			mistakes('--declaration'),
			runWithin(shop, 'bunx', 'vite', 'build'),
			runWithin(shop, 'bash', '-c', `${deploy} --help`)
		];
		await Promise.allSettled(checks);
		const found = await Promise.all(checks);
		expect(found.slice(0, 2)).toEqual([[], []]);
		await writeFile(join(shop, 'src/unnamed.ts'), UNNAMED);
		const refused = await promisify(execFile)('node', ['src/unnamed.ts'], { cwd: shop }).then(
			() => 'nothing',
			({ stderr }: { readonly stderr: string }) => stderr
		);
		expect(refused).toContain(NEEDS_ID);
		const assets = join(shop, 'dist/assets');
		const built = await Promise.all(
			(await readdir(assets)).map((file) => readFile(join(assets, file), 'utf8'))
		);
		expect(built.filter((code) => code.includes(NEEDS_ID))).toEqual([]);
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
		const notAllowed = await underPolicyOfDocs(page, `http://127.0.0.1:${web}`);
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
		const title = page.getByRole('heading', { level: 1 });
		await expect(title.and(page.getByText('New product'))).toHaveCount(0);
		await expect(title).toHaveText('Enamel mug');
		const read = page.waitForEvent(
			'requestfinished',
			(request) => !!request.postData()?.includes('session')
		);
		await form.getByRole('link', { name: 'Products' }).click();
		await form.getByRole('link', { name: 'Enamel mug' }).click();
		await expect(title).toHaveText('Enamel mug');
		await expect(form.getByText('Blue, with a white rim')).toBeVisible();
		const request = await read;
		const again = () => page.request.fetch(request).then((answer) => answer.text());
		expect(await again()).not.toContain('SessionEnded');
		await page.route('**/api/sign-out', (route) => route.fulfill({ status: 502 }), { times: 1 });
		await signOut(page);
		await expect(signIn).toBeVisible();
		await expect.poll(again).toContain('SessionEnded');
		expect(notAllowed).toEqual([]);
	} finally {
		for (const process of started) process.kill();
	}
});
