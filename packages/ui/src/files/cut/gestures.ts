import * as Effect from 'effect/Effect';
import * as Queue from 'effect/Queue';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import { Component, Mount, UiSchema } from 'effect/ui';
import { startNoFling } from '#repo/components/internal';
import { listening } from '../../focus.ts';
import type { Corner, Point } from './part.ts';
import { addressOf } from './picture-file.ts';

const STEADY = 4;

const Place = Schema.Struct({ x: Schema.Finite, y: Schema.Finite });

export const Gesture = UiSchema.TaggedEnum({
	Took: {
		what: Schema.Literals(['part', 'photo', 'fingers', 'corner']),
		corner: Schema.Tuple([Schema.Boolean, Schema.Boolean]),
		at: Place
	},
	Dragged: { to: Place },
	Spread: { by: Schema.Finite },
	Tapped: { at: Place },
	Released: {}
});
export type Gesture = typeof Gesture.Type;

const cornerOf = (target: Element): Corner | undefined => {
	const corner = target.closest<HTMLElement>('[data-corner]')?.dataset['corner'];
	return corner === undefined ? undefined : [corner.includes('right'), corner.includes('lower')];
};

const awayFrom = (one: Point, other: Point) => Math.hypot(one.x - other.x, one.y - other.y);

const watch = (photo: HTMLElement, signal: AbortSignal, tell: (gesture: Gesture) => void) => {
	const held = new Map<number, Point>();
	let first: Point = { x: 0, y: 0 };
	let apart = 0;
	let isTap = false;
	const placeOf = ({ x, y }: Point) => {
		const box = photo.getBoundingClientRect();
		return { x: (x - box.left) / box.width, y: (y - box.top) / box.height };
	};
	const spreadNow = () => {
		const [one, other] = [...held.values()];
		return one && other ? awayFrom(one, other) : 0;
	};
	const letGo = (event: PointerEvent, isEnd: boolean) => {
		if (!held.delete(event.pointerId) || held.size > 0) return;
		if (isEnd && isTap) tell(Gesture.Tapped({ at: placeOf(event) }));
		tell(Gesture.Released());
	};
	const hear = {
		pointerdown: (event: PointerEvent) => {
			const { target, button, pointerId, x, y } = event;
			if (button !== 0 || held.size > 1 || !(target instanceof Element)) return;
			held.set(pointerId, { x, y });
			photo.querySelector<HTMLElement>('[data-part]')?.focus({ preventScroll: true });
			const at = placeOf(event);
			if (held.size === 2) {
				apart = spreadNow();
				isTap = false;
				return tell(Gesture.Took({ what: 'fingers', corner: [true, true], at }));
			}
			first = { x, y };
			apart = 0;
			const corner = cornerOf(target);
			const isOnPart = target.closest('[data-part]') !== null;
			isTap = !isOnPart;
			return tell(
				Gesture.Took({
					what: corner ? 'corner' : isOnPart ? 'part' : 'photo',
					corner: corner ?? [true, true],
					at
				})
			);
		},
		pointermove: (event: PointerEvent) => {
			const { pointerId, x, y } = event;
			if (!held.has(pointerId)) return;
			held.set(pointerId, { x, y });
			if (held.size === 2) {
				if (apart > 0) tell(Gesture.Spread({ by: spreadNow() / apart }));
				return;
			}
			isTap &&= awayFrom(first, { x, y }) < STEADY;
			if (!isTap && apart === 0) tell(Gesture.Dragged({ to: placeOf(event) }));
		},
		pointerup: (event: PointerEvent) => letGo(event, true),
		pointercancel: (event: PointerEvent) => letGo(event, false)
	};
	photo.addEventListener('pointerdown', hear.pointerdown, { signal });
	for (const name of ['pointermove', 'pointerup', 'pointercancel'] as const)
		window.addEventListener(name, hear[name], { signal });
	photo.addEventListener('mousedown', (event) => event.preventDefault(), { signal });
	startNoFling(photo, signal);
};

export const WatchGestures = Mount.makeStream('WatchGestures', {}, (photo: HTMLElement) =>
	Stream.callback<Gesture>((queue) =>
		Effect.map(listening, ({ signal }) =>
			watch(photo, signal, (gesture) => Queue.offerUnsafe(queue, gesture))
		)
	)
);

export const ShowFile = Mount.make(
	'ShowFile',
	{ args: { file: Schema.instanceOf(File) } },
	(picture: HTMLImageElement, { file }) =>
		Effect.map(addressOf(file), (address) => {
			picture.src = address;
			return Component.noop;
		})
);
