import * as Effect from 'effect/Effect';
import { ChoicesUnread, ReadChoices } from '#repo/fields/internal';
import type { Setup } from './kit.ts';
import type { Reader, ReaderNeeds } from './read-choices.ts';

export const choicesFrom = (setup: Setup) =>
	ReadChoices.toLayer(
		Effect.map(Effect.context<ReaderNeeds>(), (context) => {
			let read: Reader | undefined;
			return (asked) =>
				Effect.tryPromise({
					try: () => import('./read-choices.ts'),
					catch: () => new ChoicesUnread({ refused: false })
				}).pipe(
					Effect.flatMap(({ readerOf }) =>
						read ? Effect.succeed(read) : Effect.provideContext(readerOf(setup), context)
					),
					Effect.flatMap((made) => (read ??= made)(asked))
				);
		})
	);
