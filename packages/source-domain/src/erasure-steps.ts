import * as Effect from 'effect/Effect';
import * as Schedule from 'effect/Schedule';
import { partsLeftIn } from './import-receiving.ts';
import type { Listed } from './origin.ts';
import type { Runs } from './run.ts';
import { openDeletions, openRunRows, type RecordStore } from './store.ts';

export type ErasureStep = (
	listed: Listed,
	PilasterRun: Runs['PilasterRun']
) => Effect.Effect<(id: string) => Effect.Effect<void>, never, RecordStore>;

const emptyLines: ErasureStep = ({ resourceName, origin }, PilasterRun) =>
	Effect.gen(function* () {
		const rows = yield* openRunRows;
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
				yield* rows.erased(resource);
			});
		return Effect.fn(function* (id: string) {
			const named = yield* resourcesOf(origin.aggregate.aggregateName);
			yield* Effect.forEach(new Set([...named, resourceName]), emptyIn(id), { discard: true });
		});
	});

export const BEFORE_THE_VALUES_GO: readonly ErasureStep[] = [];
export const AFTER_THE_VALUES_ARE_GONE: readonly ErasureStep[] = [emptyLines];
