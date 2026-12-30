import * as NodeServices from '@effect/platform-node/NodeServices';
import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as FileSystem from 'effect/FileSystem';
import * as HttpServerRequest from 'effect/http/HttpServerRequest';
import * as Layer from 'effect/Layer';
import * as Redacted from 'effect/Redacted';
import { FileStore, FolderFiles, layerFolder } from '#repo/source-domain/files';

const MOST_BYTES = 20_000_000;

export class FirstFiles extends Context.Service<
	FirstFiles,
	{
		readonly put: (
			file: { readonly key: string; readonly type: string },
			bytes: Uint8Array<ArrayBuffer>
		) => Effect.Effect<void>;
	}
>()('demo/FirstFiles') {}

const withRoom = (store: FileStore['Service'], { answer }: FolderFiles['Service']) => {
	const held = new Map<string, number>();
	let first = 0;
	const roomFor = (size: number) =>
		Effect.gen(function* () {
			for (const key of held.keys()) {
				const total = [...held.values()].reduce((sum, each) => sum + each, first + size);
				if (total <= MOST_BYTES) return;
				held.delete(key);
				yield* store.remove(key);
			}
		});
	const files: FileStore['Service'] = {
		...store,
		upload: (file) =>
			Effect.andThen(
				roomFor(file.size),
				Effect.tap(store.upload(file), () => Effect.sync(() => held.set(file.key, file.size)))
			),
		remove: (key) =>
			Effect.tap(store.remove(key), () =>
				Effect.sync(() => [key, `${key}.small`].forEach((each) => held.delete(each)))
			)
	};
	const put: FirstFiles['Service']['put'] = ({ key, type }, bytes) =>
		Effect.gen(function* () {
			const { length: size } = bytes;
			if (yield* store.head(key)) return;
			const { address, headers } = yield* store.upload({ key, type, size });
			const request = new Request(new URL(Redacted.value(address), 'http://localhost'), {
				method: 'PUT',
				headers: { ...headers, 'content-length': String(size) },
				body: bytes
			});
			const { status } = yield* Effect.provideService(
				answer,
				HttpServerRequest.HttpServerRequest,
				HttpServerRequest.fromWeb(request)
			);
			if (status !== 200) return yield* Effect.die(new Error(`The first file got ${status}`));
			first += size;
		}).pipe(Effect.orDie);
	return Context.make(FileStore, files).pipe(Context.add(FirstFiles, { put }));
};

const FolderLive = Layer.unwrap(
	Effect.gen(function* () {
		const { makeTempDirectoryScoped } = yield* FileSystem.FileSystem;
		return layerFolder({ folder: yield* makeTempDirectoryScoped({ prefix: 'demo-files-' }) });
	})
).pipe(Layer.provide(NodeServices.layer), Layer.orDie);

export const FilesLive = Layer.effectContext(
	Effect.gen(function* () {
		return withRoom(yield* FileStore, yield* FolderFiles);
	})
).pipe(Layer.provideMerge(FolderLive));
