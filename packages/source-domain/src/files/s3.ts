import * as Clock from 'effect/Clock';
import * as Config from 'effect/Config';
import * as Effect from 'effect/Effect';
import * as Xml from 'effect/encoding/Xml';
import * as FetchHttpClient from 'effect/http/FetchHttpClient';
import * as HttpClient from 'effect/http/HttpClient';
import * as HttpClientRequest from 'effect/http/HttpClientRequest';
import * as Layer from 'effect/Layer';
import * as Redacted from 'effect/Redacted';
import * as Stream from 'effect/Stream';
import { signedAddress, type Bucket } from './sign.ts';
import {
	CACHE_CONTROL,
	checked,
	dispositionOf,
	FileStore,
	FileStoreFailed,
	headersOf,
	OPEN_SECONDS,
	UPLOAD_SECONDS,
	windowOf
} from './store.ts';

type During = FileStoreFailed['during'];
type Signing = Parameters<typeof signedAddress>[1];

const OWN_SECONDS = 60;
const PATIENCE = '30 seconds';
const AT_ONCE = 10;

const failed = (during: During, reason: string) => new FileStoreFailed({ during, reason });

const codeIn = (error: unknown): string | undefined => {
	if (!(error instanceof Error)) return undefined;
	const code = 'code' in error ? error.code : undefined;
	return typeof code === 'string' && /^\w+$/.test(code) ? code : codeIn(error.cause);
};

const elementsIn = (text: string, name: string) =>
	Stream.make(text).pipe(
		Stream.pipeThroughChannel(Xml.decodeString()),
		Stream.pipeThroughChannel(Xml.elements([name])),
		Stream.runCollect
	);

const within = (element: Xml.Element | undefined, name: string) =>
	(element?.children ?? []).filter(
		(child): child is Xml.Element => typeof child !== 'string' && child.name === name
	);

const textIn = (element: Xml.Element | undefined, name: string) =>
	within(element, name)[0]?.children.join('') ?? '';

const isEndpoint = (text: string) => {
	if (!URL.canParse(text)) return false;
	const { protocol, search, hash, username, password } = new URL(text);
	return /^https?:$/.test(protocol) && [search, hash, username, password].join('') === '';
};

const hasBucket = ({ endpoint, bucket }: Bucket) => {
	const { hostname, pathname } = new URL(endpoint);
	return (
		pathname.replace(/\/+$/, '').endsWith(`/${bucket}`) ||
		(hostname.startsWith(`${bucket}.`) && /\.(amazonaws|cloudflarestorage)\.com$/.test(hostname))
	);
};

const checkedBucket = Effect.fnUntraced(function* (bucket: Bucket) {
	const values = { ...bucket, secretKey: Redacted.value(bucket.secretKey) };
	const empty = Object.entries(values).flatMap(([name, value]) => (value.trim() ? [] : [name]));
	if (empty.length > 0) return yield* failed('start', `${empty.join(' and ')} is empty`);
	if (!isEndpoint(bucket.endpoint))
		return yield* failed('start', 'endpoint is no address such as "https://s3.example.com"');
	if (hasBucket(bucket))
		return yield* failed(
			'start',
			`endpoint has the bucket "${bucket.bucket}" in it, so take it out. The bucket is a setting of its own`
		);
	return bucket;
});

const openBucket = Effect.fnUntraced(function* (options: Config.Wrap<Bucket>) {
	const bucket = yield* checkedBucket(yield* Config.unwrap(options));
	const client = yield* HttpClient.HttpClient;

	const sign = (during: During, asked: Omit<Signing, 'now'>, startOf = (now: number) => now) =>
		Effect.flatMap(Clock.currentTimeMillis, (now) =>
			Effect.tryPromise({
				try: () => signedAddress(bucket, { ...asked, now: startOf(now) }),
				catch: () => failed(during, `no address can be signed for the key ${asked.key}`)
			})
		);

	const ask = Effect.fnUntraced(
		function* (during: During, asked: Pick<Signing, 'method' | 'key' | 'query'>) {
			const address = yield* sign(during, { ...asked, seconds: OWN_SECONDS });
			const request = HttpClientRequest.make(asked.method)(address, {
				headers: { 'accept-encoding': 'identity' }
			});
			const { status, headers, text } = yield* client.execute(request);
			return { status, headers, text: yield* text };
		},
		(asking, during) =>
			asking.pipe(
				Effect.provideService(HttpClient.TracerDisabledWhen, () => true),
				Effect.provideService(FetchHttpClient.RequestInit, { redirect: 'manual' }),
				Effect.timeoutOrElse({
					duration: PATIENCE,
					orElse: () => Effect.fail(failed(during, `no answer within ${PATIENCE}`))
				}),
				Effect.catchTag('HttpClientError', (error) =>
					Effect.fail(failed(during, `no answer, ${codeIn(error) ?? 'the connection failed'}`))
				)
			)
	);

	const codeOf = (text: string) =>
		elementsIn(text, 'Error').pipe(
			Effect.map(([error]) => /^\w+$/.exec(textIn(error, 'Code'))?.[0]),
			Effect.orElseSucceed(() => undefined)
		);

	const refused = (during: During, status: number, code?: string) =>
		failed(during, `it answers ${[status, ...(code ? [code] : [])].join(' ')}`);

	const removeOne = Effect.fnUntraced(function* (key: string) {
		const { status, text } = yield* ask('remove', { method: 'DELETE', key });
		if (status === 200 || status === 204) return;
		const code = yield* codeOf(text);
		if (code !== 'NoSuchKey') return yield* refused('remove', status, code);
	});

	const listed = Effect.fnUntraced(function* (prefix: string) {
		const query = { 'list-type': '2', prefix };
		const { status, text } = yield* ask('remove', { method: 'GET', key: '', query });
		if (status !== 200) return yield* refused('remove', status, yield* codeOf(text));
		const [list] = yield* elementsIn(text, 'ListBucketResult').pipe(Effect.orElseSucceed(() => []));
		const keys = within(list, 'Contents').map((file) => textIn(file, 'Key'));
		if (!list || (keys.length === 0 && textIn(list, 'IsTruncated') === 'true'))
			return yield* failed('remove', 'it answers with no list of keys');
		if (!keys.every((key) => key.startsWith(prefix)))
			return yield* failed('remove', `it lists keys outside of ${prefix}`);
		return keys;
	});

	const removeAll = (
		prefix: string,
		gone: ReadonlySet<string>
	): Effect.Effect<void, FileStoreFailed> =>
		Effect.gen(function* () {
			const keys = yield* listed(prefix);
			if (keys.length === 0) return;
			if (keys.some((key) => gone.has(key)))
				return yield* failed('remove', `it keeps files in ${prefix} after their removal`);
			yield* Effect.forEach(keys, removeOne, { concurrency: AT_ONCE, discard: true });
			yield* removeAll(prefix, new Set(keys));
		});

	return checked({
		upload: ({ key, type, size }) => {
			const headers = headersOf({ type });
			const all = { ...headers, 'content-length': String(size) };
			return sign('upload', { method: 'PUT', key, seconds: UPLOAD_SECONDS, headers: all }).pipe(
				Effect.map((address) => ({ address: Redacted.make(address), headers }))
			);
		},
		open: ({ key, type, name }) => {
			const query = {
				'response-cache-control': CACHE_CONTROL,
				'response-content-encoding': 'identity',
				'response-content-disposition': dispositionOf({ type, name }),
				'response-content-type': type
			};
			return sign('open', { method: 'GET', key, seconds: OPEN_SECONDS, query }, windowOf).pipe(
				Effect.map((address) => Redacted.make(address))
			);
		},
		head: Effect.fn('FileStore.head')(function* (key) {
			const { status, headers } = yield* ask('head', { method: 'HEAD', key });
			if (status === 404) return null;
			if (status !== 200) return yield* refused('head', status);
			const size = Number(headers['content-length'] ?? NaN);
			if (!Number.isSafeInteger(size)) return yield* failed('head', 'it answers without a size');
			return { type: headers['content-type'] ?? 'application/octet-stream', size };
		}),
		remove: Effect.fn('FileStore.remove')(removeOne),
		removeFolder: Effect.fn('FileStore.removeFolder')((folder: string) =>
			removeAll(`${folder}/`, new Set())
		)
	});
});

export const layerS3 = (options: Config.Wrap<Bucket>) =>
	Layer.effect(FileStore, openBucket(options)).pipe(Layer.provide(FetchHttpClient.layer));
