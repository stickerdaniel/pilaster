import * as Effect from 'effect/Effect';
import { vi } from 'vitest';

export const withoutRandomUuid = <A, E, R>(ask: () => Effect.Effect<A, E, R>) =>
	Effect.acquireUseRelease(
		Effect.sync(() =>
			vi.stubGlobal('crypto', {
				subtle: crypto.subtle,
				getRandomValues: crypto.getRandomValues.bind(crypto)
			})
		),
		ask,
		() => Effect.sync(() => vi.unstubAllGlobals())
	);
