import * as Effect from 'effect/Effect';
import { Component, Mount } from 'effect/ui';
import { stayOffField } from './off-field.ts';
import { returnFocus } from './return-focus.ts';

const DIALOG = ':has(> [data-slot=dialog-content], > * > [data-slot=drawer-content])';

const showAgain = (popup: HTMLElement, source: Element | null) => {
	const marked = popup.querySelectorAll('[autofocus]');
	for (const each of marked) each.removeAttribute('autofocus');
	popup.hidePopover();
	popup.showPopover(source instanceof HTMLElement ? { source } : {});
	for (const each of marked) each.setAttribute('autofocus', '');
};

export const PopupsFirst = Mount.make('PopupsFirst', {}, (messages: HTMLElement) =>
	Effect.as(
		Effect.acquireRelease(
			Effect.sync(() => {
				const controller = new AbortController();
				stayOffField(messages, controller.signal);
				returnFocus(messages, controller.signal);
				const opened = new Map<HTMLElement, Element | null>();
				let isRaising = false;
				const raise = () => {
					for (const popup of opened.keys())
						if (!popup.matches(':popover-open')) opened.delete(popup);
					const shown = [...opened];
					const dialog = shown.findLastIndex(([popup]) => popup.matches(DIALOG));
					isRaising = true;
					for (const [popup, source] of shown.slice(dialog + 1)) showAgain(popup, source);
					isRaising = false;
				};
				document.addEventListener(
					'beforetoggle',
					(event) => {
						if (isRaising) return event.stopPropagation();
						const { target, newState, source } = event;
						if (!(target instanceof HTMLElement)) return;
						if (target === messages) {
							if (newState === 'open') queueMicrotask(raise);
							return;
						}
						opened.delete(target);
						if (newState === 'open') opened.set(target, source);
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
