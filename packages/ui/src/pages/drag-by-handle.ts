import * as Effect from 'effect/Effect';
import { Component, Mount } from 'effect/ui';
import { listening } from '../focus.ts';

const HANDLE = '[data-sortable-handle]';

const handleAt = ({ target }: Event) =>
	target instanceof Element ? target.closest<HTMLElement>(HANDLE) : null;

export const DragByHandle = Mount.make('DragByHandle', {}, (row: HTMLElement) =>
	Effect.map(listening, ({ signal }) => {
		row.addEventListener(
			'pointerdown',
			(event) => {
				if (!handleAt(event)) event.stopPropagation();
			},
			{ signal }
		);
		row.addEventListener(
			'click',
			(event) => {
				if (!document.activeElement?.closest(HANDLE)) handleAt(event)?.focus();
			},
			{ signal }
		);
		return Component.noop;
	})
);
