import * as Effect from 'effect/Effect';
import * as Queue from 'effect/Queue';
import * as Stream from 'effect/Stream';
import { Mount } from 'effect/ui';
import { Act } from './acts.ts';
import { CHANGE, type CellSpot } from './cells.ts';
import { cellOf, spotOf } from './watch-cells.ts';

const HOLD = '500 millis';
const STEADY = 10;

export const HoldCell = Mount.makeStream('HoldCell', {}, (marker: HTMLElement) => {
	let isHeld = false;
	const touched = Stream.callback<CellSpot | null>((queue) =>
		Effect.acquireRelease(
			Effect.sync(() => {
				const frame = marker.parentElement ?? marker;
				const listening = new AbortController();
				const { signal } = listening;
				let from: PointerEvent | undefined;
				const release = () => {
					from = undefined;
					Queue.offerUnsafe(queue, null);
				};
				frame.addEventListener(
					'pointerdown',
					(event) => {
						const cell = cellOf(event.target);
						isHeld = false;
						if (event.pointerType !== 'touch' || !cell?.querySelector(`[${CHANGE}]`)) return;
						from = event;
						Queue.offerUnsafe(queue, spotOf(cell));
					},
					{ signal }
				);
				window.addEventListener(
					'pointermove',
					({ clientX, clientY }) => {
						if (from && Math.hypot(clientX - from.clientX, clientY - from.clientY) > STEADY)
							release();
					},
					{ signal }
				);
				window.addEventListener('pointerup', release, { signal });
				window.addEventListener('pointercancel', release, { signal });
				frame.addEventListener('contextmenu', (event) => isHeld && event.preventDefault(), {
					signal
				});
				window.addEventListener(
					'click',
					(event) => {
						if (!isHeld) return;
						isHeld = false;
						event.preventDefault();
						event.stopImmediatePropagation();
					},
					{ signal, capture: true }
				);
				return listening;
			}),
			(listening) => Effect.sync(() => listening.abort())
		)
	);
	return touched.pipe(
		Stream.switchMap((spot) =>
			spot ? Stream.fromEffect(Effect.as(Effect.sleep(HOLD), spot)) : Stream.empty
		),
		Stream.map((spot) => {
			isHeld = true;
			return Act.Opened({ spot, phone: true });
		})
	);
});
