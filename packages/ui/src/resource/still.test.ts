import * as Effect from 'effect/Effect';
import * as AsyncResult from 'effect/reactivity/AsyncResult';
import { expect, test } from 'vitest';
import { AtWork, heldStill } from './still.ts';

const OPENED = 1000;

test.each([
	['read on this page', 'shown', OPENED],
	['kept from an earlier visit', 'answer', OPENED - 1]
])('a person at work who has a value %s sees the %s after a round', (_, seen, timestamp) =>
	Effect.runPromise(
		Effect.gen(function* () {
			const shown = Effect.succeed(AsyncResult.success('shown', { timestamp }));
			const held = heldStill(shown, Effect.succeed('answer'), {
				cache: {} as never,
				since: OPENED
			});
			expect(yield* held).toBe(seen);
		}).pipe(Effect.provideService(AtWork, () => true))
	)
);
