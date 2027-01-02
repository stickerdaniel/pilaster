import { chmod, cp, mkdir, readdir, stat } from 'node:fs/promises';
import { request } from 'node:http';
import { join } from 'node:path';
import * as Clock from 'effect/Clock';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import type * as FileSystem from 'effect/FileSystem';
import * as PlatformError from 'effect/PlatformError';
import * as Redacted from 'effect/Redacted';
import * as Scope from 'effect/Scope';
import * as Stream from 'effect/Stream';
import { expect, onTestFinished, test } from 'vitest';
import { openFolder, temporary } from '../testing/storages.ts';
import { makeTime } from '../testing/time.ts';
import { folderOf } from './index.ts';

const STEPS = [
	'link',
	'makeDirectory',
	'makeTempDirectoryScoped',
	'remove',
	'rename',
	'writeFile',
	'writeFileString'
] as const;

const full = PlatformError.systemError({
	_tag: 'Unknown',
	module: 'FileSystem',
	method: 'write',
	description: 'ENOSPC'
});

const setUp = () => {
	const scope = Scope.makeUnsafe();
	const run = <A, E>(effect: Effect.Effect<A, E, Scope.Scope>) =>
		Effect.runPromise(Effect.provideService(effect, Scope.Scope, scope));
	onTestFinished(() => run(Scope.close(scope, Exit.void)));
	return run;
};
type Run = ReturnType<typeof setUp>;

const breaking = (broken: Effect.Effect<void, PlatformError.PlatformError>) => {
	let left = Infinity;
	let reached = false;
	const changed = (files: FileSystem.FileSystem) =>
		Object.fromEntries(
			STEPS.map((name) => {
				const step = files[name] as (...asked: unknown[]) => Effect.Effect<unknown>;
				return [
					name,
					(...asked: unknown[]) =>
						Effect.suspend((): Effect.Effect<unknown, PlatformError.PlatformError> => {
							left -= 1;
							if (left !== 0) return step(...asked);
							reached = true;
							return Effect.andThen(broken, step(...asked));
						})
				];
			})
		) as Partial<FileSystem.FileSystem>;
	const after = (steps: number) => {
		left = steps;
		reached = false;
	};
	return { changed, after, isReached: () => reached };
};

const uploading = async (
	run: Run,
	{ store, origin }: Effect.Success<ReturnType<typeof openFolder>>,
	signal?: AbortSignal
) => {
	const allowed = await run(store.upload({ key: 'a/front', type: 'image/png', size: 1 }));
	const url = new URL(Redacted.value(allowed.address), origin);
	const answer = await fetch(url, {
		method: 'PUT',
		headers: allowed.headers,
		body: 'x',
		...(signal ? { signal } : {})
	});
	return answer.status;
};

const filesIn = async (folder: string) =>
	(await readdir(folder, { recursive: true, withFileTypes: true })).filter((entry) =>
		entry.isFile()
	);

const PICTURE = { type: 'image/png', size: 1 };

test('an upload that fails at any step leaves no file, and the next one works', async () => {
	const run = setUp();
	for (let step = 1; ; step += 1) {
		const disk = breaking(Effect.fail(full));
		const opened = await run(Effect.flatMap(temporary, (at) => openFolder(at, disk.changed)));
		disk.after(step);
		const status = await uploading(run, opened);
		if (!disk.isReached()) {
			expect(step).toBeGreaterThan(3);
			return;
		}
		if (status === 200) continue;
		expect([step, status, await run(opened.store.head('a/front'))]).toEqual([step, 500, null]);
		expect(await uploading(run, opened)).toBe(200);
		expect(await run(opened.store.head('a/front'))).toEqual(PICTURE);
	}
});

test('a server that is killed at any step of an upload leaves a whole file or none', async () => {
	const run = setUp();
	for (let step = 1; ; step += 1) {
		const pause = Promise.withResolvers<void>();
		const disk = breaking(Effect.promise(() => pause.promise));
		const opened = await run(Effect.flatMap(temporary, (at) => openFolder(at, disk.changed)));
		disk.after(step);
		const stop = new AbortController();
		const upload = uploading(run, opened, stop.signal).catch(() => 'stopped');
		let answer: unknown;
		void upload.then((status) => (answer = status));
		await expect.poll(() => disk.isReached() || answer !== undefined).toBe(true);
		if (!disk.isReached()) {
			expect(answer).toBe(200);
			expect(step).toBeGreaterThan(3);
			return;
		}
		const killed = await run(temporary);
		await cp(opened.folder, killed, { recursive: true });
		stop.abort();
		pause.resolve();
		await upload;
		const next = await run(openFolder(killed));
		const head = await run(next.store.head('a/front'));
		const wanted = head === null ? 200 : 412;
		expect([null, PICTURE]).toContainEqual(head);
		expect([step, await uploading(run, next)]).toEqual([step, wanted]);
		expect(await run(next.store.head('a/front'))).toEqual(PICTURE);
	}
});

test('a server that is killed during an upload leaves no bytes after its next start', async () => {
	const run = setUp();
	const opened = await run(Effect.flatMap(temporary, (at) => openFolder(at)));
	const size = 5_000_000;
	const { address, headers } = await run(
		opened.store.upload({ key: 'a/front', type: 'image/png', size })
	);
	const upload = request(new URL(Redacted.value(address), opened.origin), {
		method: 'PUT',
		headers: { ...headers, 'content-length': size }
	});
	upload.on('error', () => undefined);
	upload.write(new Uint8Array(1_000_000));
	await expect.poll(async () => (await filesIn(opened.folder)).length).toBe(1);
	const killed = await run(temporary);
	await cp(opened.folder, killed, { recursive: true });
	upload.destroy();
	expect(await filesIn(killed)).toHaveLength(1);
	await run(openFolder(killed));
	expect(await filesIn(killed)).toEqual([]);
});

test.for(['makeDirectory', 'writeFileString', 'rename'] as const)(
	'a server that stops during the step %s of an upload stores the whole file first',
	async (step) => {
		const run = setUp();
		const [reached, pause] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
		let isUploading = false;
		const slow = (files: FileSystem.FileSystem) => {
			const act = files[step] as (...asked: unknown[]) => Effect.Effect<unknown>;
			return {
				[step]: (...asked: unknown[]) =>
					Effect.promise(async () => {
						if (isUploading) reached.resolve();
						if (isUploading) await pause.promise;
						return Effect.runPromise(act(...asked));
					})
			};
		};
		const folder = await run(temporary);
		const server = Scope.makeUnsafe();
		const opened = await run(Effect.provideService(openFolder(folder, slow), Scope.Scope, server));
		isUploading = true;
		const stop = new AbortController();
		const upload = uploading(run, opened, stop.signal).catch(() => 'stopped');
		await reached.promise;
		stop.abort();
		expect(await upload).toBe('stopped');
		const left = run(Scope.close(server, Exit.void)).then(() => filesIn(folder));
		await new Promise((next) => setTimeout(next, 200));
		pause.resolve();
		expect((await left).map(({ name }) => name)).toEqual(['front', 'front']);
	}
);

test('a removal that fails at any step is complete the second time', async () => {
	const run = setUp();
	for (const how of ['remove', 'removeFolder'] as const)
		for (let step = 1; ; step += 1) {
			const disk = breaking(Effect.fail(full));
			const opened = await run(Effect.flatMap(temporary, (at) => openFolder(at, disk.changed)));
			expect(await uploading(run, opened)).toBe(200);
			disk.after(step);
			const removal = opened.store[how](how === 'remove' ? 'a/front' : 'a');
			const exit = await run(Effect.exit(removal));
			if (!disk.isReached()) break;
			expect(Exit.isFailure(exit)).toBe(true);
			await run(removal);
			expect(await filesIn(opened.folder)).toEqual([]);
		}
});

test('an upload during the removal of its folder keeps its type or goes', async () => {
	const run = setUp();
	for (let step = 1; ; step += 1) {
		const pause = Promise.withResolvers<void>();
		const disk = breaking(Effect.promise(() => pause.promise));
		const opened = await run(Effect.flatMap(temporary, (at) => openFolder(at, disk.changed)));
		expect(await uploading(run, opened)).toBe(200);
		disk.after(step);
		let isRemoved = false;
		const removal = run(opened.store.removeFolder('a')).then(() => (isRemoved = true));
		await expect.poll(() => disk.isReached() || isRemoved).toBe(true);
		if (isRemoved) return;
		const upload = uploading(run, opened);
		await new Promise((next) => setTimeout(next, 100));
		pause.resolve();
		await Promise.all([removal, upload]);
		expect([null, PICTURE]).toContainEqual(await run(opened.store.head('a/front')));
	}
});

test('two uploads of two types to one key leave the type of the file that stays', async () => {
	const run = setUp();
	const { store, origin } = await run(Effect.flatMap(temporary, (at) => openFolder(at)));
	for (let round = 0; round < 20; round += 1) {
		const key = `a/${round}`;
		const types = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
		const answers = await Promise.all(
			types.map(async (type) => {
				const { address, headers } = await run(store.upload({ key, type, size: 1 }));
				const url = new URL(Redacted.value(address), origin);
				return (await fetch(url, { method: 'PUT', headers, body: 'x' })).status;
			})
		);
		expect(answers.toSorted()).toEqual([200, 412, 412, 412]);
		expect(await run(store.head(key))).toEqual({ type: types[answers.indexOf(200)], size: 1 });
	}
});

test('nobody else on the machine reads a file', async () => {
	const run = setUp();
	const parent = await run(temporary);
	await chmod(parent, 0o755);
	const folder = join(parent, 'shop', 'files');
	await mkdir(join(parent, 'shop'));
	const opened = await run(openFolder(folder));
	expect(await uploading(run, opened)).toBe(200);
	expect(((await stat(folder)).mode & 0o777).toString(8)).toBe('700');
});

test('an upload that takes more than an hour ends and leaves nothing', async () => {
	const run = setUp();
	const { clock, jump } = await run(makeTime);
	const { store, origin, folder } = await run(
		Effect.flatMap(temporary, (at) => openFolder(at)).pipe(
			Effect.provideService(Clock.Clock, clock)
		)
	);
	const begin = async (key: string) => {
		const { address, headers } = await run(store.upload({ key, type: 'image/png', size: 2 }));
		const upload = request(new URL(Redacted.value(address), origin), {
			method: 'PUT',
			headers: { ...headers, 'content-length': 2 }
		});
		const answer = new Promise((resolve, reject) => {
			upload.on('response', ({ statusCode }) => resolve(statusCode));
			upload.on('error', reject);
		});
		upload.write('x');
		return { upload, answer };
	};
	const slow = await begin('a/slow');
	const endless = await begin('a/endless');
	await expect.poll(async () => (await filesIn(folder)).length).toBe(2);
	await run(jump('59 minutes'));
	slow.upload.end('x');
	expect(await slow.answer).toBe(200);
	await run(jump('2 minutes'));
	expect(await endless.answer).toBe(408);
	endless.upload.destroy();
	expect(await readdir(join(folder, 'arriving'))).toEqual([]);
	expect(await run(store.head('a/slow'))).toEqual({ type: 'image/png', size: 2 });
	expect(await run(store.head('a/endless'))).toBeNull();
});

test('a removal goes on when the disk takes no path of this length', async () => {
	const run = setUp();
	const longest = process.platform === 'darwin' ? 1024 : 4096;
	const parent = await run(temporary);
	const deep = `${parent}/${'d'.repeat(99)}`.padEnd(longest, `/${'d'.repeat(99)}`);
	const { store } = await run(openFolder(deep.slice(0, longest - 400).replace(/\/$/, '')));
	const at = folderOf('Product', 'a'.repeat(600));
	expect(await run(store.head(`${at}/front`))).toBeNull();
	await run(store.remove(`${at}/front`));
	await run(store.removeFolder(at));
});

test('a folder that takes no file is refused by its reason alone, and the path is left to the log', () =>
	setUp()(
		Effect.gen(function* () {
			const folder = yield* temporary;
			const { writer } = yield* openFolder(folder, () => ({
				makeTempDirectoryScoped: ({ directory } = {}) =>
					Effect.fail(
						PlatformError.systemError({
							_tag: 'PermissionDenied',
							module: 'FileSystem',
							method: 'makeTempDirectoryScoped',
							...(directory !== undefined && { pathOrDescriptor: directory })
						})
					)
			}));
			const failure = yield* Effect.flip(
				writer.write({ key: 'works/a', type: 'text/csv', content: Stream.empty })
			);
			expect(failure).toMatchObject({ _tag: 'StorageRefused', reason: 'PermissionDenied' });
			expect(String(failure.cause)).toContain(folder);
		})
	));
