import * as Effect from 'effect/Effect';
import { Component, Mount } from 'effect/ui';
import { listening } from '../focus.ts';

const HANDLE = '[data-sortable-handle]';

const isOnHandle = ({ target }: Event) =>
	target instanceof Element && target.closest(HANDLE) !== null;

const keepCaretUntilRelease = (signal: AbortSignal) => {
	const selection = getSelection();
	if (!selection) return;
	const release = () => Reflect.deleteProperty(selection, 'removeAllRanges');
	selection.removeAllRanges = () => undefined;
	for (const type of ['pointerup', 'pointercancel'])
		addEventListener(type, release, { capture: true, once: true, signal });
	signal.addEventListener('abort', release, { once: true });
};

export const DragByHandle = Mount.make('DragByHandle', {}, (row: HTMLElement) =>
	Effect.map(listening, ({ signal }) => {
		row.addEventListener(
			'pointerdown',
			(event) => {
				if (!isOnHandle(event)) event.stopPropagation();
				else if (event.pointerType !== 'mouse') keepCaretUntilRelease(signal);
			},
			{ signal }
		);
		return Component.noop;
	})
);
