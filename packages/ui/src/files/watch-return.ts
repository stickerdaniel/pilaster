import * as Effect from 'effect/Effect';
import * as Queue from 'effect/Queue';
import * as Stream from 'effect/Stream';
import { Mount, Query } from 'effect/ui';
import { HtmlMount } from 'effect/ui/html';

const PAUSE = '10 seconds';

const tabShows = Stream.callback<boolean>((queue) =>
	Effect.flatMap(Query.Visibility, ({ get, subscribe }) =>
		Effect.acquireRelease(
			Effect.sync(() => {
				Queue.offerUnsafe(queue, get());
				return subscribe((visible) => Queue.offerUnsafe(queue, visible));
			}),
			(release) => Effect.sync(release)
		)
	)
);

export const tabIsShown = Stream.runHead(Stream.filter(tabShows, (visible) => visible));

export const WatchReturn = Mount.makeStream('WatchReturn', {}, (mark: Element) =>
	tabShows.pipe(
		Stream.drop(1),
		Stream.merge(Stream.fromEffect(Effect.as(Effect.sleep(PAUSE), true))),
		Stream.filter((visible) => visible),
		Stream.switchMap(() =>
			HtmlMount.onScreen(mark, {}).pipe(
				Stream.filter((seen) => seen),
				Stream.take(1)
			)
		)
	)
);
