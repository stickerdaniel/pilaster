import * as Effect from 'effect/Effect';
import { Component, Mount } from 'effect/ui';

const KEYS = 'aria-keyshortcuts';

export const UndoKeys = Mount.make('UndoKeys', {}, (hint: HTMLElement) =>
	Effect.as(
		Effect.acquireRelease(
			Effect.sync(() => {
				const button = hint.parentElement;
				const tell = () => {
					hint.hidden = document.querySelector('[data-typed]') !== null;
					if (hint.hidden) button?.removeAttribute(KEYS);
					else button?.setAttribute(KEYS, 'Control+Z Meta+Z');
				};
				const typing = new MutationObserver(tell);
				typing.observe(document.body, {
					childList: true,
					subtree: true,
					attributeFilter: ['data-typed']
				});
				tell();
				return () => {
					typing.disconnect();
					button?.removeAttribute(KEYS);
				};
			}),
			(stop) => Effect.sync(stop)
		),
		Component.noop
	)
);
