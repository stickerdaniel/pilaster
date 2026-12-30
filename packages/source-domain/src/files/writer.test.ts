import { readdir } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Fiber from 'effect/Fiber';
import * as Redacted from 'effect/Redacted';
import * as Schema from 'effect/Schema';
import * as Scope from 'effect/Scope';
import * as Stream from 'effect/Stream';
import { afterAll, beforeAll, describe, expect, onTestFinished, test } from 'vitest';
import { bucketOf, openStorage } from '../testing/storages.ts';
import { FileWriter } from './index.ts';
import { signedAddress } from './sign.ts';

const MEGABYTE = 1024 * 1024;
const TEXT = { type: 'text/csv', name: 'Lager für Berlin.csv' };

class Cut extends Schema.TaggedError<Cut>()('Cut', {}) {}

const megabytes = (count: number, sign: number) =>
	Stream.map(Stream.range(1, count), () => new Uint8Array(MEGABYTE).fill(sign));
const words = (text: string) => Stream.make(new TextEncoder().encode(text));

describe.each(['folder', 'S3'] as const)(
	'a file of the server in a storage of the kind %s',
	(kind) => {
		const scope = Scope.makeUnsafe();
		const run = <A, E>(effect: Effect.Effect<A, E, Scope.Scope>) =>
			Effect.runPromise(Effect.provideService(effect, Scope.Scope, scope));

		let storage: Effect.Success<ReturnType<typeof openStorage>>;
		beforeAll(async () => {
			storage = await run(openStorage(kind));
		}, 120_000);
		afterAll(() => run(Scope.close(scope, Exit.void)));

		const opened = Effect.fnUntraced(function* (key: string) {
			const address = yield* storage.writer.open({ key, ...TEXT });
			return yield* Effect.promise(() => fetch(storage.urlOf(address)));
		});
		const signsOf = async (answer: Response) => {
			const content = new Uint8Array(await answer.arrayBuffer());
			return [content.length, content[0], content.at(-1)];
		};
		const bucketAsks = async (
			method: 'GET' | 'POST' | 'PUT',
			key: string,
			query: Readonly<Record<string, string>>,
			body?: string
		) => {
			const { bucket } = storage;
			if (!bucket) throw new Error('Only a bucket keeps parts');
			const secretKey = Redacted.make(bucket.secret);
			const asked = { method, key, query, now: Date.now(), seconds: 60 };
			const answer = await fetch(await signedAddress({ ...bucket, secretKey }, asked), {
				method,
				...(body !== undefined && { body })
			});
			return answer.text();
		};
		const partsLeft = async () => {
			if (storage.folder !== undefined) return readdir(join(storage.folder, 'arriving'));
			const listed = await bucketAsks('GET', '', { uploads: '' });
			expect(listed).toContain('ListMultipartUploadsResult');
			return [...listed.matchAll(/<Key>(.*?)<\/Key>/g)].map(([, key]) => key);
		};

		test('a file of unknown size is written, opened by its name, replaced and removed', () =>
			run(
				Effect.gen(function* () {
					const { writer, store } = storage;
					const file = { key: 'works/spring', type: TEXT.type };
					expect(yield* writer.write({ ...file, content: Stream.empty })).toBe(0);
					expect(yield* writer.write({ ...file, content: words('first') })).toBe(5);
					const answer = yield* opened(file.key);
					expect(answer.headers.get('content-type')).toContain('text/csv');
					expect(answer.headers.get('content-disposition')).toBe(
						"attachment; filename*=UTF-8''Lager%20f%C3%BCr%20Berlin.csv"
					);
					expect(yield* Effect.promise(() => answer.text())).toBe('first');
					const plan = { key: file.key, type: 'image/png', name: 'plan.png', saves: true };
					const address = yield* writer.open(plan);
					const picture = yield* Effect.promise(() => fetch(storage.urlOf(address)));
					expect(picture.headers.get('content-disposition')).toBe(
						"attachment; filename*=UTF-8''plan.png"
					);
					expect(yield* writer.write({ ...file, content: megabytes(20, 7) })).toBe(20 * MEGABYTE);
					const large = yield* opened(file.key);
					expect(yield* Effect.promise(() => signsOf(large))).toEqual([20 * MEGABYTE, 7, 7]);
					expect(yield* Effect.promise(partsLeft)).toEqual([]);
					yield* writer.remove(file.key);
					yield* writer.remove(file.key);
					expect(yield* store.head(file.key)).toBeNull();
				})
			));

		test('a file that is cut after 20 MB leaves the old one whole and no part of itself', () =>
			run(
				Effect.gen(function* () {
					const { writer } = storage;
					const file = { key: 'works/cut', type: TEXT.type };
					yield* writer.write({ ...file, content: megabytes(17, 1) });
					const content = Stream.concat(megabytes(20, 2), Stream.fail(new Cut()));
					expect(yield* Effect.flip(writer.write({ ...file, content }))).toBeInstanceOf(Cut);
					const kept = yield* opened(file.key);
					expect(yield* Effect.promise(() => signsOf(kept))).toEqual([17 * MEGABYTE, 1, 1]);
					expect(yield* Effect.promise(partsLeft)).toEqual([]);
				})
			));

		test('a browser cannot replace the file with an upload', () =>
			run(
				Effect.gen(function* () {
					const { store, writer, urlOf } = storage;
					const file = { key: 'works/signed', type: TEXT.type };
					yield* writer.write({ ...file, content: words('report') });
					const { address, headers } = yield* store.upload({ ...file, size: 5 });
					const { status } = yield* Effect.promise(() =>
						fetch(urlOf(address), { method: 'PUT', headers, body: 'other' })
					);
					expect(status).toBe(412);
					const kept = yield* opened(file.key);
					expect(yield* Effect.promise(() => kept.text())).toBe('report');
				})
			));

		test('a link opens the file for 15 minutes', () =>
			run(
				Effect.gen(function* () {
					const { writer, ago, urlOf } = storage;
					const file = { key: 'works/link', type: TEXT.type };
					yield* writer.write({ ...file, content: words('report') });
					const statusAfter = Effect.fnUntraced(function* (minutes: number) {
						const address = yield* ago(minutes, writer.open({ ...file, name: 'a.csv' }));
						return (yield* Effect.promise(() => fetch(urlOf(address)))).status;
					});
					expect(yield* statusAfter(14)).toBe(200);
					expect(yield* statusAfter(16)).toBe(403);
				})
			));

		test.runIf(kind === 'S3')(
			'the parts of a dead server go with the next file and with the removal',
			() =>
				run(
					Effect.gen(function* () {
						const { writer } = storage;
						const leave = (key: string) =>
							Effect.promise(async () => {
								const begun = await bucketAsks('POST', key, { uploads: '' });
								const uploadId = /<UploadId>(.*?)<\/UploadId>/.exec(begun)?.[1] ?? '';
								await bucketAsks('PUT', key, { partNumber: '1', uploadId }, 'part');
							});
						for (const key of ['works/a', 'works/a', 'works/ab', 'works/b']) yield* leave(key);
						yield* writer.write({ key: 'works/a', type: TEXT.type, content: words('whole') });
						expect(yield* Effect.promise(partsLeft)).toEqual(['works/ab', 'works/b']);
						yield* writer.remove('works/b');
						expect(yield* Effect.promise(partsLeft)).toEqual(['works/ab']);
						yield* writer.remove('works/ab');
					})
				)
		);
	}
);

const answering = async (answer: (request: IncomingMessage, response: ServerResponse) => void) => {
	const server = createServer(answer);
	await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
	onTestFinished(() => {
		server.closeAllConnections();
		server.close();
	});
	return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
};

const shopAt = (endpoint: string) =>
	bucketOf({
		endpoint,
		bucket: 'shop',
		region: 'auto',
		accessKey: 'tester',
		secret: 'secret'
	});

const failuresAt = (endpoint: string) =>
	Effect.runPromise(
		Effect.gen(function* () {
			const { write, remove } = yield* FileWriter;
			const failures = yield* Effect.forEach(
				[write({ key: 'a', type: 'text/csv', content: megabytes(20, 1) }), remove('a')],
				Effect.flip
			);
			return failures.map(({ _tag, reason }) => [_tag, reason]);
		}).pipe(Effect.provide(shopAt(endpoint)))
	);

test.each([
	[503, 'SlowDown', 'StorageAway'],
	[429, 'TooManyRequests', 'StorageAway'],
	[400, 'RequestTimeout', 'StorageAway'],
	[403, 'AccessDenied', 'StorageRefused'],
	[501, 'NotImplemented', 'StorageRefused']
] as const)('a storage that answers %i %s says so as %s', async (status, code, tag) => {
	const endpoint = await answering((_, response) =>
		response.writeHead(status).end(`<Error><Code>${code}</Code></Error>`)
	);
	const failure = [tag, `it answers ${status} ${code}`];
	expect(await failuresAt(endpoint)).toEqual([failure, failure]);
});

test('a storage without an answer is away', async () => {
	const endpoint = await answering((request) => request.socket.destroy());
	const tags = (await failuresAt(endpoint)).map(([tag]) => tag);
	expect(tags).toEqual(['StorageAway', 'StorageAway']);
});

test('an upload that somebody else took away begins again, and an error in a good answer counts', async () => {
	const endpoint = await answering((request, response) => {
		const { method, url = '' } = request;
		request.resume();
		if (method === 'GET') return response.end('<ListMultipartUploadsResult/>');
		if (method === 'POST' && url.includes('uploads='))
			return response.end(
				'<InitiateMultipartUploadResult><UploadId>one</UploadId></InitiateMultipartUploadResult>'
			);
		if (method === 'PUT') return response.writeHead(200, { etag: '"part"' }).end();
		if (method === 'POST') return response.end('<Error><Code>InternalError</Code></Error>');
		return response.writeHead(404).end('<Error><Code>NoSuchUpload</Code></Error>');
	});
	expect(await failuresAt(endpoint)).toEqual([
		['StorageAway', 'it answers 500 InternalError'],
		['StorageAway', 'it answers 404 NoSuchUpload']
	]);
});

test('a storage that hangs in the middle of a file lets a stopped writer go within three seconds', async () => {
	const endpoint = await answering(({ method, url = '' }, response) => {
		if (method === 'GET') response.end('<ListMultipartUploadsResult/>');
		if (method === 'POST' && url.includes('uploads='))
			response.end(
				'<InitiateMultipartUploadResult><UploadId>one</UploadId></InitiateMultipartUploadResult>'
			);
	});
	let sent = 0;
	const content = Stream.tap(megabytes(20, 1), () => Effect.sync(() => void (sent += 1)));
	await Effect.runPromise(
		Effect.gen(function* () {
			const { write } = yield* FileWriter;
			const writing = yield* Effect.forkChild(write({ key: 'a', type: 'text/csv', content }));
			while (sent < 16) yield* Effect.sleep('20 millis');
			yield* Effect.sleep('200 millis');
			const from = Date.now();
			yield* Fiber.interrupt(writing);
			expect(Date.now() - from).toBeLessThan(3000);
		}).pipe(Effect.provide(shopAt(endpoint)))
	);
});
