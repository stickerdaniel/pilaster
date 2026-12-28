import * as Effect from 'effect/Effect';
import * as Queue from 'effect/Queue';
import * as Stream from 'effect/Stream';
import { Mount } from 'effect/ui';
import { dressIn } from '../dress.ts';
import { dragIn } from './drag.ts';
import type { Dragged } from './ghosts.ts';
import { liftIn } from './lift.ts';

const dress = dressIn(`@layer components {
	[data-slot='calendar-entry'][data-moves] {
		-webkit-touch-callout: none;
		user-select: none;
	}
	[data-moving] {
		opacity: 0.5;
	}
	[data-dragging] * {
		cursor: grabbing;
		user-select: none;
	}
	[data-slot='calendar-end'] {
		position: absolute;
		inset: auto 0 0;
		z-index: 1;
		height: min(6px, 25%);
		cursor: ns-resize;
		&::after {
			position: absolute;
			bottom: 2px;
			left: 50%;
			width: 20px;
			height: 2px;
			translate: -50%;
			border-radius: 1px;
			background: var(--bar);
			content: '';
			opacity: 0;
			@media (pointer: coarse) {
				opacity: 0.6;
			}
		}
		:is(:hover, :focus-visible) > &::after {
			opacity: 1;
		}
	}
}`);

export const EditTimes = Mount.makeStream('EditTimes', {}, (grid: HTMLElement) =>
	Stream.callback<Dragged>((queue) =>
		Effect.gen(function* () {
			const holds = yield* Queue.unbounded<Effect.Effect<void>>();
			const hold = (next: Effect.Effect<void>) => {
				Queue.offerUnsafe(holds, next);
			};
			yield* Stream.fromQueue(holds).pipe(
				Stream.switchMap(Stream.fromEffect),
				Stream.runDrain,
				Effect.forkScoped
			);
			yield* Effect.acquireRelease(
				Effect.sync(() => {
					const region = grid.closest<HTMLElement>('[role=region]') ?? grid;
					dress(region.ownerDocument);
					const listening = new AbortController();
					const offer = (dragged: Dragged) => Queue.offerUnsafe(queue, dragged);
					const stops = [
						dragIn(region, listening.signal, offer, hold),
						liftIn(region, listening.signal, offer)
					];
					return () => {
						for (const stop of stops) stop();
						listening.abort();
					};
				}),
				(stop) => Effect.sync(stop)
			);
		})
	)
);
