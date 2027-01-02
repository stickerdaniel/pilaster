import * as Effect from 'effect/Effect';
import { Component, Mount } from 'effect/ui';
import { stayOffField } from './off-field.ts';
import { returnFocus } from './return-focus.ts';

const DIALOG = ':has(> [data-slot=dialog-content], > * > [data-slot=drawer-content])';

const showAgain = (popup: HTMLElement) => {
	const marked = popup.querySelectorAll('[autofocus]');
	for (const each of marked) each.removeAttribute('autofocus');
	popup.hidePopover();
	popup.showPopover();
	for (const each of marked) each.setAttribute('autofocus', '');
};

export const PopupsFirst = Mount.make('PopupsFirst', {}, (messages: HTMLElement) =>
	Effect.as(
		Effect.acquireRelease(
			Effect.sync(() => {
				const controller = new AbortController();
				stayOffField(messages, controller.signal);
				returnFocus(messages, controller.signal);
				let opened: readonly HTMLElement[] = [];
				let isRaising = false;
				const raise = () => {
					opened = opened.filter((popup) => popup.matches(':popover-open'));
					const dialog = opened.findLastIndex((popup) => popup.matches(DIALOG));
					isRaising = true;
					for (const popup of opened.slice(dialog + 1)) showAgain(popup);
					isRaising = false;
				};
				document.addEventListener(
					'beforetoggle',
					(event) => {
						if (isRaising) return event.stopPropagation();
						const { target, newState } = event;
						if (!(target instanceof HTMLElement)) return;
						if (target === messages) {
							if (newState === 'open') queueMicrotask(raise);
							return;
						}
						const others = opened.filter((popup) => popup !== target);
						opened = newState === 'open' ? [...others, target] : others;
					},
					{ capture: true, signal: controller.signal }
				);
				return controller;
			}),
			(controller) => Effect.sync(() => controller.abort())
		),
		Component.noop
	)
);
