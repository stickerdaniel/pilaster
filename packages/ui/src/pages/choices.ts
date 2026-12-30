import * as Effect from 'effect/Effect';
import { Query } from 'effect/ui';
import type { SourceOf } from '#repo/core/internal';
import { ChoicesUnread, ReadChoices } from '#repo/fields/internal';
import { Caller } from '../session/sessions.ts';
import type { Setup } from './kit.ts';
import type { readerOf } from './read-choices.ts';

const timesLeft = Effect.gen(function* () {
	const signals = [yield* Query.Visibility, yield* Query.Connectivity];
	let count = 0;
	yield* Effect.forEach(signals, ({ subscribe }) =>
		Effect.acquireRelease(
			Effect.sync(() =>
				subscribe((value) => {
					if (!value) count += 1;
				})
			),
			(release) => Effect.sync(release)
		)
	);
	return () => count;
});

export const choicesFrom = (setup: Setup) =>
	ReadChoices.toLayer(
		Effect.gen(function* () {
			const caller = yield* Caller;
			const left = yield* timesLeft;
			const sources = yield* Effect.context<SourceOf<string>>();
			let read: ReturnType<typeof readerOf> | undefined;
			return (asked) =>
				Effect.tryPromise({
					try: async () =>
						(read ??= (await import('./read-choices.ts')).readerOf(setup, caller, sources, left)),
					catch: () => new ChoicesUnread({ refused: false })
				}).pipe(Effect.flatMap((read) => read(asked)));
		})
	);
