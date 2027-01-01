import * as Effect from 'effect/Effect';
import { Mount } from 'effect/ui';

const PRESSED = 'button, a, label';
const STILL = 10;

const placeOf = (part: HTMLElement) => {
	const { left, top } = part.getBoundingClientRect();
	return `${left} ${top}`;
};

let press:
	| { readonly part: HTMLElement; readonly place: string; readonly x: number; readonly y: number }
	| undefined;

export const HoldPress = Mount.make('HoldPress', {}, (around: HTMLElement) =>
	Effect.callback<never>(() => {
		const controller = new AbortController();
		const { signal } = controller;
		around.addEventListener(
			'pointerdown',
			({ target, clientX: x, clientY: y }) => {
				const part = target instanceof Element && target.closest<HTMLElement>(PRESSED);
				press = part ? { part, place: placeOf(part), x, y } : undefined;
			},
			{ signal }
		);
		around.ownerDocument.addEventListener(
			'click',
			(event) => {
				if (!press || event.detail === 0) return;
				const { part, place, x, y } = press;
				press = undefined;
				if (event.composedPath().includes(part)) return;
				const isStill = Math.hypot(event.clientX - x, event.clientY - y) < STILL;
				if (!isStill || placeOf(part) === place) return;
				(part instanceof HTMLLabelElement ? part.control : part)?.click();
			},
			{ capture: true, signal }
		);
		return Effect.sync(() => controller.abort());
	})
);
