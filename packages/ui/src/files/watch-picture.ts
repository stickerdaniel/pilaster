import * as Effect from 'effect/Effect';
import * as Queue from 'effect/Queue';
import * as Stream from 'effect/Stream';
import { Mount } from 'effect/ui';

export interface Drawn {
	readonly width: number;
	readonly height: number;
	readonly at: number;
}

export const WatchPicture = Mount.makeStream('WatchPicture', {}, (picture: HTMLImageElement) =>
	Stream.callback<Drawn>((queue) =>
		Effect.acquireRelease(
			Effect.sync(() => {
				const listening = new AbortController();
				const tell = () => {
					const { naturalWidth: width, naturalHeight: height } = picture;
					Queue.offerUnsafe(queue, { width, height, at: performance.now() });
				};
				for (const name of ['load', 'error'])
					picture.addEventListener(name, tell, { signal: listening.signal });
				if (picture.complete) tell();
				return listening;
			}),
			(listening) => Effect.sync(() => listening.abort())
		)
	)
);
