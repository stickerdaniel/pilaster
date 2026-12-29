import * as Effect from 'effect/Effect';
import * as Schedule from 'effect/Schedule';
import { FileStore, folderOf } from './files/store.ts';
import { partsLeftIn } from './import-receiving.ts';
import type { Listed } from './origin.ts';
import type { Runs } from './run.ts';
import { openDeletions, openRunRows, type RecordStore } from './store.ts';
import { removeErased } from './work-files.ts';

export type ErasureStep = (
	listed: Listed,
	PilasterRun: Runs['PilasterRun']
) => Effect.Effect<(id: string) => Effect.Effect<void>, never, RecordStore>;

const emptyLines: ErasureStep = ({ resourceName, origin }, PilasterRun) =>
	Effect.gen(function* () {
		const rows = yield* openRunRows;
		const removeFiles = yield* removeErased(rows);
		const { resourcesOf } = yield* openDeletions;
		const partsLeft = yield* partsLeftIn(PilasterRun);
		const emptyIn = (id: string) =>
			Effect.fn(function* (resource: string) {
				yield* Effect.repeat(partsLeft(resource), {
					until: (left) => left === 0,
					schedule: Schedule.spaced('250 millis')
				});
				yield* rows.erase(resource, id);
				yield* Effect.repeat(rows.erasing(resource), {
					until: (busy) => busy === 0,
					schedule: Schedule.spaced('250 millis')
				});
				const removed = yield* Effect.exit(removeFiles(resource));
				yield* rows.erased(resource);
				yield* removed;
			});
		return Effect.fn(function* (id: string) {
			const named = yield* resourcesOf(origin.aggregate.aggregateName);
			yield* Effect.forEach(new Set([...named, resourceName]), emptyIn(id), { discard: true });
		});
	});

const removeFolder: ErasureStep = ({ origin: { aggregate, attaching } }) =>
	attaching
		? Effect.map(
				FileStore as unknown as Effect.Effect<FileStore['Service']>,
				(store) => (id) => Effect.orDie(store.removeFolder(folderOf(aggregate.aggregateName, id)))
			)
		: Effect.succeed(() => Effect.void);

export const BEFORE_THE_VALUES_GO: readonly ErasureStep[] = [removeFolder];
export const AFTER_THE_VALUES_ARE_GONE: readonly ErasureStep[] = [emptyLines];
