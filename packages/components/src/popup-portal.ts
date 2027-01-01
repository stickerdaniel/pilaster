import * as Effect from 'effect/Effect';
import { Component, Mount, type View } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import { HoldPressBeside } from './hold-press.ts';
import type { DialogParts } from './shadcn/dialog.ts';

const popupBeside = (marker: HTMLElement) =>
	marker.parentElement?.querySelector<HTMLElement>('[role$=dialog]');

const focusIn = (popup: HTMLElement) => {
	for (const element of [...popup.querySelectorAll<HTMLElement>('*'), popup])
		if ((element.tabIndex >= 0 || element === popup) && !popup.contains(document.activeElement))
			element.focus({ preventScroll: true });
};

const TakeFocus = Mount.make('TakeFocus', { beforeCommit: true }, (marker: HTMLElement) =>
	Effect.sync(() => {
		const popup = popupBeside(marker);
		if (popup) queueMicrotask(() => focusIn(popup));
		return Component.noop;
	})
);

const FINAL_FOCUS = 'data-final-focus';
const surrounding = (element: Element) => element.closest('[role$=dialog]');

let openersLeft: readonly Element[] = [];

const takeOpener = (marker: HTMLElement) => {
	const id = popupBeside(marker)?.id ?? '';
	document.querySelector(`[${FINAL_FOCUS}="${CSS.escape(id)}"]`)?.removeAttribute(FINAL_FOCUS);
	const { activeElement, body } = document;
	if (activeElement && activeElement !== body) return activeElement;
	const opener = openersLeft.find((element) => surrounding(element) === surrounding(marker));
	opener?.setAttribute(FINAL_FOCUS, id);
	return opener;
};

const KeepOpener = Mount.make('KeepOpener', { beforeCommit: true }, (marker: HTMLElement) =>
	Effect.callback<never>(() => {
		const opener = takeOpener(marker);
		return Effect.sync(() => {
			if (opener) openersLeft = [...openersLeft, opener];
			queueMicrotask(() => (openersLeft = []));
		});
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
				parts.open && h.span.key('hold').onMount(HoldPressBeside()),
				parts.open && h.span.key('opener').onMount(KeepOpener()),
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
