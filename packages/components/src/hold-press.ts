import * as Effect from 'effect/Effect';
import { Component, Mount } from 'effect/ui';

const isIn = ({ left, right, top, bottom }: DOMRect, { clientX: x, clientY: y }: MouseEvent) =>
	x >= left && x <= right && y >= top && y <= bottom;

const buttonAt = ({ target }: Event) => target instanceof Element && target.closest('button');

export const HoldPress = Mount.make('HoldPress', {}, (around: HTMLElement) =>
	Effect.as(
		Effect.acquireRelease(
			Effect.sync(() => {
				const controller = new AbortController();
				const { signal } = controller;
				let pressed: DOMRect | undefined;
				around.addEventListener(
					'pointerdown',
					(event) => {
						const button = buttonAt(event);
						if (!button) return;
						pressed = button.getBoundingClientRect();
						button.setPointerCapture(event.pointerId);
					},
					{ signal }
				);
				around.ownerDocument.addEventListener(
					'click',
					(event) => {
						if (!pressed || event.detail === 0) return;
						const box = pressed;
						pressed = undefined;
						const button = buttonAt(event);
						if (!button || !around.contains(button)) return;
						const isKept = isIn(box, event) || isIn(button.getBoundingClientRect(), event);
						if (!isKept) event.stopPropagation();
					},
					{ capture: true, signal }
				);
				return controller;
			}),
			(controller) => Effect.sync(() => controller.abort())
		),
		Component.noop
	)
);
