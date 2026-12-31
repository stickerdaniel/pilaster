import * as Domain from '@alchemy.run/domain';
import * as NodeRuntime from '@effect/platform-node/NodeRuntime';
import * as NodeServices from '@effect/platform-node/NodeServices';
import { PgClient } from '@effect/sql-pg';
import * as Config from 'effect/Config';
import * as Console from 'effect/Console';
import * as Effect from 'effect/Effect';
import * as FileSystem from 'effect/FileSystem';
import * as Layer from 'effect/Layer';
import { RecordStore } from 'pilaster/domain';
import { layerFolder } from 'pilaster/domain/files';
import { Club, resources } from './club.ts';
import { move } from './move.ts';

const OldClub = PgClient.layerConfig({ url: Config.Redacted('OLD_DATABASE_URL') });

const FilesLive = Layer.unwrap(
	Effect.gen(function* () {
		const files = yield* FileSystem.FileSystem;
		return layerFolder({ folder: yield* files.makeTempDirectoryScoped() });
	})
).pipe(Layer.provide(NodeServices.layer));

const ClubLive = Club.layer(resources.layer).pipe(
	Layer.provide([Domain.InMemory, RecordStore.layerMemory]),
	Layer.provideMerge(FilesLive)
);

move.pipe(
	Effect.flatMap((moved) =>
		Console.log(JSON.stringify({ brought: moved?.brought, left: moved?.left }, null, '\t'))
	),
	Effect.provide([ClubLive, OldClub]),
	NodeRuntime.runMain
);
