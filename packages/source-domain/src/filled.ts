import type { Progress } from '@alchemy.run/domain/Projection';
import type * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import type { Listed } from './origin.ts';
import { ListFilling } from './refusals.ts';

const LAST_ROWS_WITHIN = '1 second';

const filled = new WeakSet<Progress>();

const isFilled = Effect.fnUntraced(function* ({ rows }: Listed) {
	const progress = yield* rows.Progress as Context.Key<never, Progress>;
	if (filled.has(progress)) return true;
	const { complete } = yield* progress.history;
	if (!complete) return false;
	yield* Effect.sleep(LAST_ROWS_WITHIN);
	filled.add(progress);
	return true;
});

export const refuseWhileFilling = (lists: readonly Listed[]) =>
	Effect.forEach(
		new Set(lists),
		(listed) =>
			Effect.flatMap(isFilled(listed), (isReady) =>
				isReady ? Effect.void : Effect.fail(new ListFilling())
			),
		{ concurrency: 'unbounded', discard: true }
	);
