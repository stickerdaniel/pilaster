import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import { Component, Mount } from 'effect/ui';

let focused: Element | undefined;

export const followFocus = () => {
	if (typeof document === 'undefined') return;
	document.addEventListener('focusin', ({ target }) => {
		focused = target instanceof Element ? target : undefined;
	});
	document.addEventListener('focusout', ({ target }) =>
		queueMicrotask(() => {
			if (focused === target && focused?.isConnected) focused = undefined;
		})
	);
};

export const TakeFocus = Mount.make(
	'TakeFocus',
	{ args: { id: Schema.String }, beforeCommit: true },
	(_: HTMLElement, { id }) =>
		Effect.sync(() => {
			const input = document.getElementById(id);
			const isLost = document.activeElement?.contains(input);
			if (isLost && focused?.id === id && !focused.isConnected)
				input?.focus({ preventScroll: true });
			return Component.noop;
		})
);
