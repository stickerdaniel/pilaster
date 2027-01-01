import * as Effect from 'effect/Effect';
import { Component, Mount } from 'effect/ui';

const passToFocus = (area: HTMLElement) => (event: ClipboardEvent) => {
	const { target, clipboardData } = event;
	const focused = document.activeElement;
	if (!focused || !area.contains(focused)) return;
	if (target instanceof Node && focused.contains(target)) return;
	event.stopImmediatePropagation();
	const again = new ClipboardEvent('paste', { bubbles: true, cancelable: true });
	Object.defineProperty(again, 'clipboardData', { value: clipboardData });
	if (!focused.dispatchEvent(again)) event.preventDefault();
};

export const PasteAtFocus = Mount.make('PasteAtFocus', {}, (area: HTMLElement) =>
	Effect.as(
		Effect.acquireRelease(
			Effect.sync(() => {
				const listening = new AbortController();
				const { signal } = listening;
				addEventListener('paste', passToFocus(area), { capture: true, signal });
				return listening;
			}),
			(listening) => Effect.sync(() => listening.abort())
		),
		Component.noop
	)
);
