import * as Effect from 'effect/Effect';
import { Component, Mount, type View } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import type { DialogParts } from './shadcn/dialog.ts';

const focusIn = (popup: HTMLElement) => {
	for (const element of [...popup.querySelectorAll<HTMLElement>('*'), popup])
		if ((element.tabIndex >= 0 || element === popup) && !popup.contains(document.activeElement))
			element.focus({ preventScroll: true });
};

const TakeFocus = Mount.make('TakeFocus', { beforeCommit: true }, (marker: HTMLElement) =>
	Effect.sync(() => {
		const popup = marker.parentElement?.querySelector<HTMLElement>('[role$=dialog]');
		if (popup) queueMicrotask(() => focusIn(popup));
		return Component.noop;
	})
);

export const PopupPortal = <Msg, R = never>(
	h: Html.H<Msg>,
	parts: Pick<DialogParts, 'open' | 'openMethod' | 'initialFocus' | 'portal'>,
	contents: () => View.Children<Msg, R>,
	shows?: string
) => {
	const by = () =>
		parts.openMethod ??
		(globalThis.matchMedia?.('(pointer:coarse)').matches ? 'touch' : 'keyboard');
	return (
		parts
			.portal(h.div)
			?.children(
				contents(),
				parts.open &&
					(shows !== undefined || by() === 'keyboard') &&
					parts
						.initialFocus(h.span)
						.forward(({ elementAttrs }) =>
							elementAttrs['autofocus'] === undefined
								? h.span
								: h.span.key(`${shows}`).onMount(TakeFocus())
						)
			) ?? h.el('template')
	);
};
