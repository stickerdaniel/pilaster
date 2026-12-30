import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { inspect } from 'node:util';
import * as Cause from 'effect/Cause';
import * as Clock from 'effect/Clock';
import * as Config from 'effect/Config';
import * as ConfigProvider from 'effect/ConfigProvider';
import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Fiber from 'effect/Fiber';
import * as Layer from 'effect/Layer';
import * as Logger from 'effect/Logger';
import * as Redacted from 'effect/Redacted';
import * as Tracer from 'effect/Tracer';
import { expect, onTestFinished, test } from 'vitest';
import { bucketOf } from '../testing/storages.ts';
import { makeTime } from '../testing/time.ts';
import { FileStore, layerS3 } from './index.ts';

const SECRET = 'the-secret-of-the-bucket';
const at = (endpoint: string) => ({
	endpoint,
	bucket: 'shop',
	region: 'auto',
	accessKey: 'tester',
	secret: SECRET
});

const serving = async (answer: (request: IncomingMessage, response: ServerResponse) => void) => {
	const asked: string[] = [];
	const server = createServer((request, response) => {
		asked.push(
			`${request.method} ${request.url?.replaceAll(/X-Amz[^&]*&?/g, '').replace(/[?&]$/, '')}`
		);
		answer(request, response);
	});
	await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
	onTestFinished(() => {
		server.closeAllConnections();
		server.close();
	});
	return { asked, endpoint: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
};

const closedPort = async () => {
	const server = createServer();
	await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
	const { port } = server.address() as AddressInfo;
	await new Promise((closed) => server.close(closed));
	return `http://127.0.0.1:${port}`;
};

const using = <A, E>(endpoint: string, use: (store: FileStore['Service']) => Effect.Effect<A, E>) =>
	Effect.flatMap(FileStore, use).pipe(Effect.provide(bucketOf(at(endpoint))));

const asksOf = (store: FileStore['Service']) => [
	store.head('a/front'),
	store.remove('a/front'),
	store.removeFolder('a')
];

const reasonsAt = (endpoint: string) =>
	Effect.runPromise(
		using(endpoint, (store) =>
			Effect.forEach(asksOf(store), (ask) =>
				Effect.map(Effect.flip(ask), ({ _tag, during, reason }) => [_tag, during, reason])
			)
		)
	);

const listOf = (keys: readonly string[], more = '') =>
	`<?xml version="1.0" encoding="UTF-8"?><ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">${more}${keys.map((key) => `<Contents><Key>${key}</Key><Size>1</Size></Contents>`).join('')}</ListBucketResult>`;

test('a storage that is down is a typed error', async () => {
	expect(await reasonsAt(await closedPort())).toEqual([
		['FileStoreFailed', 'head', 'no answer, ECONNREFUSED'],
		['FileStoreFailed', 'remove', 'no answer, ECONNREFUSED'],
		['FileStoreFailed', 'remove', 'no answer, ECONNREFUSED']
	]);
});

test('a storage that never answers is a typed error after 30 seconds', async () => {
	const waiting = Promise.withResolvers<void>();
	const { endpoint } = await serving(() => waiting.resolve());
	const error = await Effect.runPromise(
		Effect.gen(function* () {
			const { clock, jump } = yield* makeTime;
			const asking = yield* using(endpoint, (store) => Effect.flip(store.head('a/front'))).pipe(
				Effect.provideService(Clock.Clock, clock),
				Effect.forkChild
			);
			yield* Effect.promise(() => waiting.promise);
			yield* jump('31 seconds');
			return yield* Fiber.join(asking);
		})
	);
	expect(error).toMatchObject({ _tag: 'FileStoreFailed', reason: 'no answer within 30 seconds' });
});

test('an answer that refuses keeps its code, and nothing counts as removed', async () => {
	const { endpoint } = await serving((request, response) => {
		response.statusCode = 404;
		response.end(
			request.method === 'HEAD'
				? undefined
				: `<Error><Code>NoSuchBucket</Code><Message>There is no bucket</Message></Error>`
		);
	});
	const reasons = await Effect.runPromise(
		using(endpoint, (store) =>
			Effect.forEach([store.remove('a/front'), store.removeFolder('a')], Effect.flip)
		)
	);
	expect(reasons.map(({ reason }) => reason)).toEqual([
		'it answers 404 NoSuchBucket',
		'it answers 404 NoSuchBucket'
	]);
});

test('a redirect to another address is not followed', async () => {
	const elsewhere = await serving((_, response) => response.end());
	const { endpoint } = await serving((_, response) => {
		response.writeHead(307, { location: elsewhere.endpoint }).end();
	});
	expect((await reasonsAt(endpoint)).map(([, , reason]) => reason)).toEqual([
		'it answers 307',
		'it answers 307',
		'it answers 307'
	]);
	expect(elsewhere.asked).toEqual([]);
});

test.each([
	['lists a key of another folder', listOf(['a/front', 'ab/front']), 'it lists keys outside of a/'],
	['answers with a page', '<html><body>Welcome</body></html>', 'it answers with no list of keys'],
	['cuts its answer', listOf(['a/front']).slice(0, -5), 'it answers with no list of keys'],
	[
		'has more keys and names none',
		listOf([], '<IsTruncated>true</IsTruncated>'),
		'it answers with no list of keys'
	],
	['lists a key with a step up', listOf(['a/../b']), 'no address can be signed for the key a/../b']
])('a storage that %s loses no file', async (_, list, reason) => {
	const { endpoint, asked } = await serving((_, response) => response.end(list));
	const error = await Effect.runPromise(
		using(endpoint, (store) => Effect.flip(store.removeFolder('a')))
	);
	expect(error.reason).toBe(reason);
	expect(asked).toEqual(['GET /shop/?list-type=2&prefix=a%2F']);
});

test('a storage that keeps a file after its removal is a typed error', async () => {
	const { endpoint, asked } = await serving((request, response) =>
		request.method === 'GET' ? response.end(listOf(['a/x &amp; y'])) : response.writeHead(204).end()
	);
	const error = await Effect.runPromise(
		using(endpoint, (store) => Effect.flip(store.removeFolder('a')))
	);
	expect(error.reason).toBe('it keeps files in a/ after their removal');
	expect(asked.filter((each) => each.startsWith('DELETE'))).toEqual(['DELETE /shop/a/x%20%26%20y']);
});

test('no error, log or span holds the secret or a signed address', async () => {
	const asked: string[] = [];
	const { endpoint } = await serving((request, response) => {
		asked.push(request.url ?? '');
		response.statusCode = 403;
		response.end(
			`<Error><Code>SignatureDoesNotMatch</Code><StringToSign>${request.url?.replaceAll('&', '&amp;')}</StringToSign></Error>`
		);
	});
	const seen: unknown[] = [];
	const spans: Tracer.Span[] = [];
	const tracer = Tracer.make({
		span: (options) => {
			const span = new Tracer.NativeSpan(options);
			spans.push(span);
			return span;
		}
	});
	const logger = Logger.make((options) => {
		seen.push(options.message, Cause.pretty(options.cause), options.cause);
	});
	for (const place of [endpoint, await closedPort()])
		await Effect.runPromise(
			using(place, (store) =>
				Effect.gen(function* () {
					const file = { key: 'a/front', type: 'image/png' };
					const upload = yield* store.upload({ ...file, size: 1 });
					const address = yield* store.open({ ...file, name: 'a.png' });
					yield* Effect.log('allowed', upload, address);
					for (const ask of asksOf(store)) {
						const exit = yield* Effect.exit(ask);
						if (Exit.isFailure(exit)) yield* Effect.logError('failed', exit.cause);
					}
				}).pipe(Effect.withSpan('work'))
			).pipe(Effect.provideService(Tracer.Tracer, tracer), Effect.provide(Logger.layer([logger])))
		);
	seen.push(bucketOf(at(endpoint)), spans);
	const told = [
		inspect(seen, { depth: 12, showHidden: true, maxStringLength: null, maxArrayLength: null }),
		JSON.stringify(seen.slice(0, -2))
	].join('\n');

	const signatures = asked.map((url) => new URL(url, endpoint).searchParams.get('X-Amz-Signature'));
	expect(signatures).toHaveLength(3);
	expect(new Set(spans.map(({ name }) => name))).toEqual(
		new Set(['work', 'FileStore.head', 'FileStore.remove', 'FileStore.removeFolder'])
	);
	expect(told).toContain('it answers 403 SignatureDoesNotMatch');
	expect(told).toContain('no answer, ECONNREFUSED');
	for (const hidden of [SECRET, 'X-Amz', ...signatures]) expect(told).not.toContain(hidden);
});

const started = (env: Readonly<Record<string, string>>) =>
	Effect.runPromise(
		Effect.scoped(
			Layer.build(
				layerS3({
					endpoint: Config.String('ENDPOINT'),
					bucket: Config.String('BUCKET'),
					region: Config.String('REGION'),
					accessKey: Config.String('KEY'),
					secretKey: Config.Redacted('SECRET')
				})
			)
		).pipe(
			Effect.map((context) => Context.get(context, FileStore)),
			Effect.provide(
				ConfigProvider.layer(
					ConfigProvider.fromEnv({
						env: {
							ENDPOINT: 'https://s3.example.com/',
							BUCKET: 'shop',
							REGION: 'auto',
							KEY: 'tester',
							SECRET,
							...env
						}
					})
				)
			)
		)
	);

test('a wrong setting stops the start with its name and without its value', async () => {
	await expect(started({ BUCKET: ' ', SECRET: ' ' })).rejects.toThrow(
		'during "start": bucket and secretKey is empty'
	);
	for (const endpoint of ['s3.example.com', 'ftp://a', `https://a:${SECRET}@b`, 'https://a?b=c']) {
		const error = await started({ ENDPOINT: endpoint }).catch((error: unknown) => error);
		expect(String(error)).toContain('endpoint is no address');
		expect(inspect(error, { depth: 9 })).not.toContain(SECRET);
	}
});

test.each([
	'https://s3.example.com/shop',
	'https://example.com/s3/shop/',
	'https://shop.s3.eu-central-1.amazonaws.com',
	'https://shop.account.r2.cloudflarestorage.com'
])('the endpoint %s has the bucket in it and stops the start', async (endpoint) => {
	await expect(started({ ENDPOINT: endpoint })).rejects.toThrow(
		'endpoint has the bucket "shop" in it, so take it out'
	);
});

test.each(['https://shop.example.com', 'https://example.com/shop/s3'])(
	'the endpoint %s starts beside a bucket with the same word',
	async (endpoint) => {
		await started({ ENDPOINT: endpoint });
	}
);

test('an address for a download stays the same for 15 minutes', async () => {
	const store = await started({});
	const { clock, jump } = await Effect.runPromise(makeTime);
	const window = 15 * 60_000;
	const open = async () =>
		Redacted.value(
			await Effect.runPromise(
				Effect.provideService(
					store.open({ key: 'a/front', type: 'image/png', name: 'a.png' }),
					Clock.Clock,
					clock
				)
			)
		);
	await Effect.runPromise(jump(window - (clock.currentTimeMillisUnsafe() % window)));
	const first = await open();
	await Effect.runPromise(jump('14 minutes'));
	expect(await open()).toBe(first);
	await Effect.runPromise(jump('2 minutes'));
	expect(await open()).not.toBe(first);
	expect(first).toMatch(/^https:\/\/s3\.example\.com\/shop\/a\/front\?/);
});

test('a storage that runs since yesterday signs like one that starts today', async () => {
	const [running, { clock, jump }] = [await started({}), await Effect.runPromise(makeTime)];
	const addressOf = (store: FileStore['Service']) =>
		Effect.runPromise(
			store
				.open({ key: 'a/front', type: 'image/png', name: 'a.png' })
				.pipe(Effect.map(Redacted.value), Effect.provideService(Clock.Clock, clock))
		);
	const yesterday = await addressOf(running);
	await Effect.runPromise(jump('1 day'));
	const today = await addressOf(running);
	expect(today).not.toBe(yesterday);
	expect(today).toBe(await addressOf(await started({})));
});
