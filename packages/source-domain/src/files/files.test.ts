import { readdir } from 'node:fs/promises';
import { request } from 'node:http';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Scope from 'effect/Scope';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { openStorage } from '../testing/storages.ts';
import { folderOf, type NewFile } from './index.ts';

const PNG = 'image/png';
const sent = (key: string, body = key): NewFile & { readonly body: string } => ({
	key,
	type: PNG,
	size: new TextEncoder().encode(body).length,
	body
});

describe.each(['folder', 'S3'] as const)('a storage of the kind %s', (kind) => {
	const scope = Scope.makeUnsafe();
	const run = <A, E>(effect: Effect.Effect<A, E, Scope.Scope>) =>
		Effect.runPromise(Effect.provideService(effect, Scope.Scope, scope));

	let storage: Effect.Success<ReturnType<typeof openStorage>>;
	beforeAll(async () => {
		storage = await run(openStorage(kind));
	}, 120_000);
	afterAll(() => run(Scope.close(scope, Exit.void)));

	const permit = async (file: NewFile, minutesAgo = 0) => {
		const { address, headers } = await run(storage.ago(minutesAgo, storage.store.upload(file)));
		return { url: storage.urlOf(address), headers };
	};
	const put = async (
		{ url, headers }: Awaited<ReturnType<typeof permit>>,
		body: string,
		other: Readonly<Record<string, string>> = {}
	) => (await fetch(url, { method: 'PUT', headers: { ...headers, ...other }, body })).status;
	const store = async (key: string, body = key) => put(await permit(sent(key, body)), body);
	const head = (key: string) => run(storage.store.head(key));
	const openAs = async (key: string, type = PNG, name = 'a.png', minutesAgo = 0) =>
		fetch(
			storage.urlOf(await run(storage.ago(minutesAgo, storage.store.open({ key, type, name }))))
		);
	const folder = () => folderOf('Product', crypto.randomUUID());

	test('a person puts a file there and opens it again under its name', async () => {
		const key = `${folder()}/bill`;
		const body = 'Straße, 20 €';
		const file = { ...sent(key, body), type: 'application/pdf' };
		expect(await head(key)).toBeNull();
		expect(await put(await permit(file), body)).toBe(200);
		expect(await head(key)).toEqual({ type: file.type, size: 15 });

		const opened = await openAs(key, file.type, 'Rechnung März (2)\r\n.pdf');
		expect(await opened.text()).toBe(body);
		expect(opened.headers.get('content-type')).toBe(file.type);
		expect(opened.headers.get('content-disposition')).toBe(
			"attachment; filename*=UTF-8''Rechnung%20M%C3%A4rz%20%282%29%0D%0A.pdf"
		);
	});

	test('a picture opens in the page, and a drawing with scripts is a download', async () => {
		const key = `${folder()}/picture`;
		await store(key);
		const shown = async (type: string) =>
			(await openAs(key, type)).headers.get('content-disposition')?.split(';')[0];
		expect(await Promise.all([PNG, 'image/svg+xml', 'text/html'].map(shown))).toEqual([
			'inline',
			'attachment',
			'attachment'
		]);
	});

	test('a second upload to the same key is refused', async () => {
		const key = `${folder()}/front`;
		const first = await permit(sent(key, 'first'));
		expect(await put(first, 'first')).toBe(200);
		expect(await put(first, 'other')).toBe(412);
		expect(await store(key, 'later')).toBe(412);
		expect(await (await openAs(key)).text()).toBe('first');
	});

	test('two uploads to one key at the same time leave one file', async () => {
		const key = `${folder()}/race`;
		const bodies = Array.from({ length: 8 }, (_, index) => `upload ${index}`);
		const answers = await Promise.all(bodies.map((body) => store(key, body)));
		expect(answers.filter((status) => status === 200)).toHaveLength(1);
		expect(await (await openAs(key)).text()).toBe(bodies[answers.indexOf(200)]);
	});

	test('an address takes no other size, type or key', async () => {
		const [key, other] = [`${folder()}/front`, `${folder()}/front`];
		const allowed = await permit(sent(key, 'four'));
		const elsewhere = allowed.url.includes(key)
			? allowed.url.replace(key, other)
			: allowed.url.replace(/(?<=Signature=)[^.]+/, (permit) =>
					Buffer.from(Buffer.from(permit, 'base64url').toString().replace(key, other)).toString(
						'base64url'
					)
				);
		expect(elsewhere).not.toBe(allowed.url);
		expect(await put(allowed, 'five!')).toBe(403);
		expect(await put(allowed, '3 3')).toBe(403);
		expect(await put(allowed, 'four', { 'content-type': 'text/html' })).toBe(403);
		expect(await put(allowed, 'four', { 'if-none-match': 'x' })).toBe(403);
		expect(await put({ ...allowed, url: elsewhere }, 'four')).toBe(403);
		expect((await fetch(allowed.url)).status).toBe(403);
		expect(await Promise.all([head(key), head(other)])).toEqual([null, null]);
		expect(await put(allowed, 'four')).toBe(200);
	});

	test('a file opens with the size that its address allowed', async () => {
		const key = `${folder()}/zipped`;
		const body = gzipSync(new Uint8Array(1_000_000));
		const { url, headers } = await permit({ key, type: 'application/pdf', size: body.length });
		await fetch(url, { method: 'PUT', headers: { ...headers, 'content-encoding': 'gzip' }, body });
		const opened = await openAs(key, 'application/pdf');
		expect((await opened.arrayBuffer()).byteLength).toBe(body.length);
	});

	test('an address without its signature opens nothing', async () => {
		const key = `${folder()}/front`;
		await store(key);
		const opened = new URL((await openAs(key)).url);
		opened.search = '';
		expect((await fetch(opened)).status).toBe(403);
	});

	test('an address for an upload ends after 5 minutes', async () => {
		const key = `${folder()}/late`;
		const file = sent(key);
		expect(await put(await permit(file, 5.1), key)).toBe(403);
		expect(await head(key)).toBeNull();
		expect(await put(await permit(file, 4.5), key)).toBe(200);
	});

	test('an address for a download holds 15 minutes and ends within 30', async () => {
		const key = `${folder()}/front`;
		await store(key);
		expect((await openAs(key, PNG, 'a.png', 14.5)).status).toBe(200);
		expect((await openAs(key, PNG, 'a.png', 30.1)).status).toBe(403);
	});

	test('an upload that stops leaves no file', async () => {
		const key = `${folder()}/stopped`;
		const size = 5_000_000;
		const { url, headers } = await permit({ key, type: PNG, size });
		const upload = request(url, { method: 'PUT', headers: { ...headers, 'content-length': size } });
		upload.on('error', () => undefined);
		const closed = new Promise((close) => upload.once('close', close));
		upload.write(new Uint8Array(1_000_000), () => upload.destroy());
		await closed;
		if (storage.folder) {
			const arriving = join(storage.folder, 'arriving');
			await expect.poll(() => readdir(arriving)).toEqual([]);
		}
		expect(await head(key)).toBeNull();
	});

	test('a file goes with its small copy and without its neighbours, and its removal can come twice', async () => {
		const at = folder();
		const names = ['face', 'face.small', 'face.smaller', 'faces'];
		await Promise.all(names.map((name) => store(`${at}/${name}`)));
		await run(storage.store.remove(`${at}/face`));
		await run(storage.store.remove(`${at}/face`));
		const left = await Promise.all(names.map((name) => head(`${at}/${name}`)));
		expect(left.map((file) => file !== null)).toEqual([false, false, true, true]);
	});

	test('a folder with more than one page of keys goes completely, and its neighbour stays', async () => {
		const shelf = crypto.randomUUID();
		const [mug, mugs] = [folderOf(shelf, 'mug'), folderOf(shelf, 'mugs')];
		const keys = Array.from({ length: 1005 }, (_, index) => `${mug}/${index}`);
		for (let start = 0; start < keys.length; start += 50)
			await Promise.all(keys.slice(start, start + 50).map((key) => store(key, 'x')));
		await store(`${mugs}/front`);
		expect(await head(keys[1004] ?? '')).not.toBeNull();

		await run(storage.store.removeFolder(mug));
		expect((await Promise.all(keys.map(head))).filter(Boolean)).toEqual([]);
		expect(await head(`${mugs}/front`)).not.toBeNull();
		await run(storage.store.removeFolder(mug));
	});

	test('each id has a folder of its own', async () => {
		const shelf = crypto.randomUUID();
		const ids = ['..', '.', '%2E%2E', 'a/b', 'a', 'a b', 'a+b', 'ä', '<&>', "it's", 'a\\b', '*'];
		const keys = ids.map((id) => `${folderOf(shelf, id)}/front`);
		expect(await Promise.all(keys.map((key, index) => store(key, ids[index])))).toEqual(
			ids.map(() => 200)
		);
		for (const [index, id] of ids.entries()) {
			expect(await (await openAs(keys[index] ?? '')).text()).toBe(id);
			await run(storage.store.removeFolder(folderOf(shelf, id)));
			const left = await Promise.all(keys.map(head));
			expect(left.map((file) => file !== null)).toEqual(ids.map((_, each) => each > index));
		}
	});

	test('a record with a long id has a folder of its own', async () => {
		const shelf = crypto.randomUUID();
		const long = 'a'.repeat(250);
		const ids = [
			long,
			`${long}+`,
			`${long}.`,
			`${long}..`,
			`${long}b`,
			`${long}/b`,
			'資料'.repeat(33)
		];
		const keys = ids.map((id) => `${folderOf(shelf, id)}/${crypto.randomUUID()}`);
		expect(await Promise.all(keys.map((key) => store(key)))).toEqual(ids.map(() => 200));
		for (const [index, id] of ids.entries()) {
			await run(storage.store.removeFolder(folderOf(shelf, id)));
			const left = await Promise.all(keys.map(head));
			expect(left.map((file) => file !== null)).toEqual(ids.map((_, each) => each > index));
		}
	});

	test('a record whose id is too long takes no file, and its removal goes on', async () => {
		const at = folderOf('Product', '資料'.repeat(500));
		await expect(run(storage.store.upload(sent(`${at}/front`)))).rejects.toThrow(
			'is no key for a file'
		);
		await run(storage.store.removeFolder(at));
	});

	test('a key that could leave its folder or name everything stops before the storage', async () => {
		const kept = `${folder()}/front`;
		await store(kept);
		const { upload, open, head: ask, remove, removeFolder } = storage.store;
		for (const key of [
			'',
			'/',
			'a/',
			'/a',
			'a//b',
			'..',
			'a/../b',
			'./a',
			'a\\..\\b',
			'a\nb',
			'\ud800',
			'\uffff',
			'\ufffe',
			'k'.repeat(256)
		])
			for (const effect of [
				upload(sent(key)),
				open({ key, type: PNG, name: 'a' }),
				ask(key),
				remove(key),
				removeFolder(key)
			])
				await expect(run(effect), key).rejects.toThrow('is no key for a file');
		const longest = `${folder()}/`.padEnd(250, 'k') + `/${'k'.repeat(224)}`.repeat(2);
		expect(await store(longest)).toBe(200);
		await expect(run(remove(`${longest}k`))).rejects.toThrow('A key has up to 700 bytes');
		for (const type of ['', 'image', 'image/png\r\nx-a: b', 'text/html; charset=utf-8'])
			await expect(run(upload({ ...sent('a/b'), type }))).rejects.toThrow('is no type of a file');
		for (const size of [-1, 1.5, NaN, Infinity])
			await expect(run(upload({ ...sent('a/b'), size }))).rejects.toThrow('is no size of a file');
		expect(await head(kept)).not.toBeNull();
	});
});
