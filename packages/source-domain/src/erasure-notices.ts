import * as Effect from 'effect/Effect';
import type { ErasureStep } from './erasure-steps.ts';
import { linkedIdsOf } from './link-erasure.ts';
import { openNoticeRows } from './store.ts';

export const removeNotices: ErasureStep = (listed) =>
	Effect.gen(function* () {
		const rows = yield* openNoticeRows;
		const linkedIds = yield* linkedIdsOf(listed);
		return Effect.fn(function* (id: string) {
			yield* rows.dropFor(listed.origin.aggregate.aggregateName, [id]);
			for (const { resource, ids } of yield* linkedIds(id))
				yield* rows.dropFor(resource.origin.aggregate.aggregateName, ids);
		});
	});
