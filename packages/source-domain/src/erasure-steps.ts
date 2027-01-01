import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Schedule from 'effect/Schedule';
import { secretsIn } from '#repo/core/internal';
import { removeNotices } from './erasure-notices.ts';
import { FileStore, folderOf } from './files/store.ts';
import { partsLeftIn } from './import-receiving.ts';
import { linkedIdsOf } from './link-erasure.ts';
import type { Listed } from './origin.ts';
import type { Runs } from './run.ts';
import { openDeletions, openRunRows, type RecordStore } from './store.ts';
import { removeErased } from './work-files.ts';

export type ErasureStep = (
	listed: Listed,
	PilasterRun: Runs['PilasterRun']
) => Effect.Effect<(id: string) => Effect.Effect<void>, never, RecordStore>;

const emptyLines: ErasureStep = (listed, PilasterRun) =>
	Effect.gen(function* () {
		const { resourceName, origin } = listed;
		const rows = yield* openRunRows;
		const removeFiles = yield* removeErased(rows);
		const { resourcesOf, emptiedFor, emptied } = yield* openDeletions;
		const { aggregateName } = origin.aggregate;
		const partsLeft = yield* partsLeftIn(PilasterRun);
		const linkedIds = yield* linkedIdsOf(listed);
		const emptyIn = (id: string, done: readonly string[]) =>
			Effect.fn(function* ([resource, ids]: readonly [string, readonly string[]]) {
				if (!done.includes(resource)) {
					yield* Effect.repeat(partsLeft(resource), {
						until: (left) => left === 0,
						schedule: Schedule.spaced('250 millis')
					});
					yield* rows.erase(resource, ids);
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
			const done = yield* emptiedFor(aggregateName, id);
			const named = [
				{ resourceName, aggregate: aggregateName, ids: [id] },
				...(yield* linkedIds(id)).flatMap(({ resource: { resourceName, origin }, ids }) =>
					ids.length > 0 ? [{ resourceName, aggregate: origin.aggregate.aggregateName, ids }] : []
				)
			];
			for (const { resourceName, aggregate, ids } of named)
				yield* Effect.forEach(
					new Set([...(yield* resourcesOf(aggregate)), resourceName]),
					(resource) => emptyIn(id, done)([resource, ids]),
					{ discard: true }
				);
		});
	});

const removeFolder: ErasureStep = ({ origin: { aggregate, attaching } }) =>
	attaching
		? Effect.map(
				FileStore as unknown as Effect.Effect<FileStore['Service']>,
				(store) => (id) => Effect.orDie(store.removeFolder(folderOf(aggregate.aggregateName, id)))
			)
		: Effect.succeed(() => Effect.void);

const removeKey: ErasureStep = ({ origin: { aggregate, sighted } }) =>
	secretsIn(sighted.schema.fields).length > 0
		? Effect.map(
				Domain.Vault as unknown as Effect.Effect<Domain.Vault['Service']>,
				(vault) => (id) => Effect.orDie(vault.shred(`${aggregate.aggregateName}/${id}`))
			)
		: Effect.succeed(() => Effect.void);

export const BEFORE_THE_VALUES_GO: readonly ErasureStep[] = [removeFolder];
export const AFTER_THE_VALUES_ARE_GONE: readonly ErasureStep[] = [
	removeNotices,
	emptyLines,
	removeKey
];
