import * as NodeServices from '@effect/platform-node/NodeServices';
import * as Effect from 'effect/Effect';
import * as FileSystem from 'effect/FileSystem';
import * as Layer from 'effect/Layer';
import { layerFolder } from '#repo/source-domain/files';

export const FilesLive = Layer.unwrap(
	Effect.gen(function* () {
		const { makeTempDirectoryScoped } = yield* FileSystem.FileSystem;
		return layerFolder({ folder: yield* makeTempDirectoryScoped({ prefix: 'demo-files-' }) });
	})
).pipe(Layer.provide(NodeServices.layer), Layer.orDie);
