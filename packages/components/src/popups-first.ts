import * as Effect from 'effect/Effect';
import { Component, Mount } from 'effect/ui';

const POPUPS =
	'[popover]:popover-open:not(:has(> [data-slot=dialog-content], > * > [data-slot=drawer-content]))';

const raisePopups = (messages: HTMLElement) => {
	for (const popup of document.querySelectorAll<HTMLElement>(POPUPS)) {
		if (popup === messages) continue;
		popup.hidePopover();
		popup.showPopover();
	}
};

export const PopupsFirst = Mount.make('PopupsFirst', {}, (messages: HTMLElement) =>
	Effect.as(
		Effect.acquireRelease(
			Effect.sync(() => {
				const controller = new AbortController();
				messages.addEventListener(
					'beforetoggle',
					({ newState }) => {
						if (newState === 'open') queueMicrotask(() => raisePopups(messages));
					},
					{ signal: controller.signal }
				);
				return controller;
			}),
			(controller) => Effect.sync(() => controller.abort())
		),
		Component.noop
	)
);
