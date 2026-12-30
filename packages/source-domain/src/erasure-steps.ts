import * as Effect from 'effect/Effect';
import * as Schedule from 'effect/Schedule';
import { removeNotices } from './erasure-notices.ts';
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
		const { resourcesOf, emptiedFor, emptied } = yield* openDeletions;
		const { aggregateName } = origin.aggregate;
		const partsLeft = yield* partsLeftIn(PilasterRun);
		const emptyIn = (id: string, done: readonly string[]) =>
			Effect.fn(function* (resource: string) {
				if (!done.includes(resource)) {
					yield* Effect.repeat(partsLeft(resource), {
						until: (left) => left === 0,
						schedule: Schedule.spaced('250 millis')
					});
					yield* rows.erase(resource, id);
					yield* emptied(aggregateName, id, resource);
				}
				yield* Effect.repeat(rows.erasing(resource), {
					until: (busy) => busy === 0,
					schedule: Schedule.spaced('250 millis')
				});
				yield* rows.erased(resource);
				yield* removeFiles(resource);
			});
		return Effect.fn(function* (id: string) {
			const named = yield* resourcesOf(aggregateName);
			const done = yield* emptiedFor(aggregateName, id);
			yield* Effect.forEach(new Set([...named, resourceName]), emptyIn(id, done), {
				discard: true
			});
		});
	});

const removeFolder: ErasureStep = ({ origin: { aggregate, attaching } }) =>
	attaching
		? Effect.map(
				FileStore as unknown as Effect.Effect<FileStore['Service']>,
				(store) => (id) => Effect.orDie(store.removeFolder(folderOf(aggregate.aggregateName, id)))
			)
		: Effect.succeed(() => Effect.void);

export const BEFORE_THE_VALUES_GO: readonly ErasureStep[] = [removeNotices, removeFolder];
export const AFTER_THE_VALUES_ARE_GONE: readonly ErasureStep[] = [emptyLines];
