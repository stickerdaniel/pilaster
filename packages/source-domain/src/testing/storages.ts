import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as NodeFileSystem from '@effect/platform-node/NodeFileSystem';
import * as NodeHttpServer from '@effect/platform-node/NodeHttpServer';
import * as Clock from 'effect/Clock';
import * as Config from 'effect/Config';
import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as FileSystem from 'effect/FileSystem';
import * as HttpEffect from 'effect/http/HttpEffect';
import * as HttpRouter from 'effect/http/HttpRouter';
import * as HttpServer from 'effect/http/HttpServer';
import * as HttpServerResponse from 'effect/http/HttpServerResponse';
import * as Layer from 'effect/Layer';
import * as Redacted from 'effect/Redacted';
import type * as Scope from 'effect/Scope';
import {
	FileStore,
	FileWriter,
	FolderFiles,
	folderRoute,
	layerFolder,
	layerS3
} from '../files/index.ts';
import { startS3 } from './s3.ts';
import { makeTime } from './time.ts';

export const bucketOf = (bucket: Effect.Success<typeof startS3>) =>
	layerS3({
		endpoint: Config.succeed(bucket.endpoint),
		bucket: Config.succeed(bucket.bucket),
		region: Config.succeed(bucket.region),
		accessKey: Config.succeed(bucket.accessKey),
		secretKey: Config.succeed(Redacted.make(bucket.secret))
	});

interface Opened {
	readonly store: FileStore['Service'];
	readonly writer: FileWriter['Service'];
	readonly bucket?: Effect.Success<typeof startS3>;
	readonly origin?: string;
	readonly folder?: string;
}

export const temporary = Effect.acquireRelease(
	Effect.promise(() => mkdtemp(join(tmpdir(), 'files-'))),
	(folder) => Effect.promise(() => rm(folder, { recursive: true }))
);

const EveryOtherAddress = HttpRouter.add('*', '/api/*', HttpServerResponse.empty({ status: 418 }));

export const openFolder = Effect.fnUntraced(function* (
	folder: string,
	changed: (files: FileSystem.FileSystem) => Partial<FileSystem.FileSystem> = () => ({})
) {
	const Disk = Layer.effect(
		FileSystem.FileSystem,
		Effect.map(FileSystem.FileSystem, (files) => ({ ...files, ...changed(files) }))
	).pipe(Layer.provide(NodeFileSystem.layer));
	const server = NodeHttpServer.layer(createServer, { host: '127.0.0.1', port: 0 });
	const context = yield* Layer.build(
		HttpRouter.serve(Layer.merge(EveryOtherAddress, folderRoute), {
			disableLogger: true,
			disableListenLog: true
		}).pipe(
			Layer.provideMerge(layerFolder({ folder }).pipe(Layer.provide(Disk))),
			Layer.provideMerge(server)
		)
	);
	const { address } = Context.get(context, HttpServer.HttpServer);
	const port = address._tag === 'UnixPathAddress' ? 0 : address.port;
	return {
		store: Context.get(context, FileStore),
		writer: Context.get(context, FileWriter),
		origin: `http://127.0.0.1:${port}`,
		answer: HttpEffect.toWebHandler(Context.get(context, FolderFiles).answer),
		folder
	};
});

const openS3: Effect.Effect<Opened, unknown, Scope.Scope> = Effect.gen(function* () {
	const bucket = yield* startS3;
	const context = yield* Layer.build(bucketOf(bucket));
	return {
		store: Context.get(context, FileStore),
		writer: Context.get(context, FileWriter),
		bucket
	};
});

export const openStorage = Effect.fnUntraced(function* (kind: 'folder' | 'S3') {
	const { clock, jump } = yield* makeTime;
	const opening: typeof openS3 =
		kind === 'folder' ? Effect.flatMap(temporary, (folder) => openFolder(folder)) : openS3;
	const { origin, ...opened } = yield* Effect.provideService(opening, Clock.Clock, clock);
	const timed = <A, E>(effect: Effect.Effect<A, E>) =>
		Effect.provideService(effect, Clock.Clock, clock);
	const ago = <A, E>(minutes: number, effect: Effect.Effect<A, E>) =>
		Effect.acquireUseRelease(
			jump(`${-minutes} minutes`),
			() => timed(effect),
			() => jump(`${minutes} minutes`)
		);
	const urlOf = (address: Redacted.Redacted<string>) =>
		new URL(Redacted.value(address), origin).href;
	return { ...opened, ago, urlOf };
});
