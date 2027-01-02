import * as Clock from 'effect/Clock';
import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Fiber from 'effect/Fiber';
import * as Base64Url from 'effect/encoding/Base64Url';
import * as FileSystem from 'effect/FileSystem';
import * as HttpRouter from 'effect/http/HttpRouter';
import * as HttpServerRequest from 'effect/http/HttpServerRequest';
import * as HttpServerResponse from 'effect/http/HttpServerResponse';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import * as Path from 'effect/Path';
import type { PlatformError } from 'effect/PlatformError';
import * as Predicate from 'effect/Predicate';
import * as Redacted from 'effect/Redacted';
import * as Result from 'effect/Result';
import * as Schema from 'effect/Schema';
import * as Semaphore from 'effect/Semaphore';
import * as Stream from 'effect/Stream';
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
import { FileWriter, folderWriter } from './writer.ts';

const HMAC = { name: 'HMAC', hash: 'SHA-256' };
const SIGNATURE = 'Signature';
const UNKNOWN_TYPE = 'application/octet-stream';
const LONGEST_UPLOAD = '1 hour';

const Permit = Schema.fromJsonString(
	Schema.Union([
		Schema.TaggedStruct('Upload', {
			key: Schema.String,
			type: Schema.String,
			size: Schema.Int,
			until: Schema.Int
		}),
		Schema.TaggedStruct('Open', {
			key: Schema.String,
			type: Schema.String,
			disposition: Schema.String,
			until: Schema.Int
		})
	])
);
type Permit = typeof Permit.Type;
type UploadPermit = Extract<Permit, { readonly _tag: 'Upload' }>;
type OpenPermit = Extract<Permit, { readonly _tag: 'Open' }>;

export class FolderFiles extends Context.Service<
	FolderFiles,
	{
		readonly at: `/${string}`;
		readonly answer: Effect.Effect<
			HttpServerResponse.HttpServerResponse,
			never,
			HttpServerRequest.HttpServerRequest
		>;
	}
>()('source-domain/FolderFiles') {}

interface Folder {
	readonly folder: string;
	readonly at?: `/${string}`;
}

const failing = (during: FileStoreFailed['during']) =>
	Effect.mapError((error: PlatformError) => new FileStoreFailed({ during, reason: error.message }));

const isTooLong = (cause: unknown) =>
	Predicate.hasProperty(cause, 'code') && cause.code === 'ENAMETOOLONG';

const openFolder = Effect.fnUntraced(function* ({ folder, at = '/api/files' }: Folder) {
	const [files, paths] = [yield* FileSystem.FileSystem, yield* Path.Path];
	const [contents, types, arriving] = ['files', 'types', 'arriving'].map((name) =>
		paths.resolve(folder, name)
	) as [string, string, string];
	const sealing = yield* Effect.promise(() =>
		crypto.subtle.importKey('raw', crypto.getRandomValues(new Uint8Array(32)), HMAC, false, [
			'sign',
			'verify'
		])
	);
	const open = yield* Effect.scope;
	const turn = yield* Semaphore.make(1);
	const alone = <A, E, R>(change: Effect.Effect<A, E, R>) =>
		turn.withPermit(Effect.uninterruptible(change));
	yield* files
		.makeDirectory(folder, { recursive: true, mode: 0o700 })
		.pipe(
			Effect.andThen(files.remove(arriving, { recursive: true, force: true })),
			Effect.andThen(files.makeDirectory(arriving)),
			failing('start')
		);

	const pathsOf = (key: string) => ({
		content: paths.join(contents, key),
		type: paths.join(types, key)
	});

	const infoOf = (path: string) =>
		files.stat(path).pipe(
			Effect.catchIf(
				({ reason }) => reason._tag === 'NotFound' || isTooLong(reason.cause),
				() => Effect.succeed(null)
			)
		);

	const fileAt = Effect.fnUntraced(function* (key: string) {
		const at = pathsOf(key);
		const info = yield* infoOf(at.content);
		if (info?.type !== 'File') return null;
		const type = yield* files
			.readFileString(at.type)
			.pipe(Effect.orElseSucceed(() => UNKNOWN_TYPE));
		return { type, size: Number(info.size) };
	});

	const addressFor = Effect.fnUntraced(function* (permit: Permit) {
		const text = new TextEncoder().encode(yield* Effect.orDie(Schema.encodeEffect(Permit)(permit)));
		const seal = yield* Effect.promise(() => crypto.subtle.sign(HMAC, sealing, text));
		const signature = [text, new Uint8Array(seal)].map(Base64Url.encode).join('.');
		return Redacted.make(`${at}?${SIGNATURE}=${signature}`);
	});

	const permitIn = Effect.fnUntraced(function* (url: string) {
		const signature = new URL(url, 'http://localhost').searchParams.get(SIGNATURE) ?? '';
		const [text, seal] = signature.split('.').map((part) => Base64Url.decode(part));
		if (!text || !seal || Result.isFailure(text) || Result.isFailure(seal)) return Option.none();
		const [signed, sent] = [new Uint8Array(text.success), new Uint8Array(seal.success)];
		const valid = yield* Effect.promise(() => crypto.subtle.verify(HMAC, sealing, sent, signed));
		if (!valid) return Option.none();
		const permit = Schema.decodeOption(Permit)(new TextDecoder().decode(signed));
		const now = yield* Clock.currentTimeMillis;
		return Option.filter(permit, ({ until }) => now < until);
	});

	const status = (code: number) => HttpServerResponse.empty({ status: code });

	const take = Effect.fnUntraced(function* ({ key, type, size }: UploadPermit) {
		const request = yield* HttpServerRequest.HttpServerRequest;
		const wanted = { ...headersOf({ type }), 'content-length': String(size) };
		if (Object.entries(wanted).some(([name, value]) => request.headers[name] !== value))
			return status(403);
		const at = pathsOf(key);
		const arrived = paths.join(
			yield* files.makeTempDirectoryScoped({ directory: arriving }),
			'content'
		);
		yield* Stream.run(request.stream, files.sink(arrived));
		if (Number((yield* files.stat(arrived)).size) !== size) return status(400);
		const publish = Effect.gen(function* () {
			if (yield* infoOf(at.content)) return status(412);
			for (const path of [at.content, at.type])
				yield* files.makeDirectory(paths.dirname(path), { recursive: true });
			yield* files.writeFileString(at.type, type);
			yield* files.rename(arrived, at.content);
			return status(200);
		});
		return yield* alone(publish);
	}, Effect.scoped);

	const give = Effect.fnUntraced(function* ({ key, type, disposition }: OpenPermit) {
		const file = yield* fileAt(key);
		if (!file) return status(404);
		return HttpServerResponse.stream(files.stream(pathsOf(key).content), {
			contentType: type,
			contentLength: file.size,
			headers: {
				'cache-control': CACHE_CONTROL,
				'content-disposition': disposition,
				'content-security-policy': 'sandbox',
				'x-content-type-options': 'nosniff'
			}
		});
	});

	const answer = Effect.gen(function* () {
		const { method, url } = yield* HttpServerRequest.HttpServerRequest;
		const permit = Option.getOrNull(yield* permitIn(url));
		if (permit?._tag === 'Upload' && method === 'PUT')
			return yield* Effect.timeoutOrElse(take(permit), {
				duration: LONGEST_UPLOAD,
				orElse: () => Effect.succeed(status(408))
			}).pipe(
				Effect.forkIn(open),
				Effect.flatMap((upload) =>
					Effect.onInterrupt(Fiber.join(upload), () => Fiber.interrupt(upload))
				)
			);
		if (permit?._tag === 'Open' && method === 'GET') return yield* give(permit);
		return status(403);
	}).pipe(Effect.orDie);

	const inSeconds = (seconds: number, now: number) => now + seconds * 1000;

	const store = checked({
		upload: ({ key, type, size }) =>
			Clock.currentTimeMillis.pipe(
				Effect.map((now) => inSeconds(UPLOAD_SECONDS, now)),
				Effect.flatMap((until) => addressFor({ _tag: 'Upload', key, type, size, until })),
				Effect.map((address) => ({ address, headers: headersOf({ type }) }))
			),
		open: ({ key, ...file }) =>
			Clock.currentTimeMillis.pipe(
				Effect.map((now) => inSeconds(OPEN_SECONDS, windowOf(now))),
				Effect.flatMap((until) =>
					addressFor({
						_tag: 'Open',
						key,
						type: file.type,
						disposition: dispositionOf(file),
						until
					})
				)
			),
		head: Effect.fn('FileStore.head')((key: string) => fileAt(key).pipe(failing('head'))),
		remove: Effect.fn('FileStore.remove')(
			function* (key: string) {
				for (const path of Object.values(pathsOf(key)))
					if ((yield* infoOf(path))?.type === 'File') yield* files.remove(path);
			},
			alone,
			failing('remove')
		),
		removeFolder: Effect.fn('FileStore.removeFolder')(
			function* (key: string) {
				for (const path of Object.values(pathsOf(key)))
					if ((yield* infoOf(path))?.type === 'Directory')
						yield* files.remove(path, { recursive: true });
			},
			alone,
			failing('remove')
		)
	});

	const { remove } = store;
	const writer = folderWriter({ files, paths, arriving, pathsOf, alone, addressFor, remove });
	return Context.make(FileStore, store).pipe(
		Context.add(FolderFiles, { at, answer }),
		Context.add(FileWriter, writer)
	);
});

export const layerFolder = (options: Folder) => Layer.effectContext(openFolder(options));

export const folderRoute = Layer.unwrap(
	Effect.map(FolderFiles, ({ at, answer }) =>
		HttpRouter.addAll([HttpRouter.route('GET', at, answer), HttpRouter.route('PUT', at, answer)])
	)
);
