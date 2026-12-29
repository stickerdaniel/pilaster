import * as Effect from 'effect/Effect';
import { Component, Mount } from 'effect/ui';
import { listening } from '../focus.ts';

const HANDLE = '[data-sortable-handle]';

const isOnHandle = ({ target }: Event) =>
	target instanceof Element && target.closest(HANDLE) !== null;

export const DragByHandle = Mount.make('DragByHandle', {}, (row: HTMLElement) =>
	Effect.map(listening, ({ signal }) => {
		row.addEventListener(
			'pointerdown',
			(event) => {
				if (!isOnHandle(event)) event.stopPropagation();
			},
			{ signal }
		);
		return Component.noop;
	})
);
