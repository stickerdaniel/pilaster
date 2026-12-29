import * as Effect from 'effect/Effect';
import { Component, Mount, type View } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import type { DialogParts } from './shadcn/dialog.ts';

const TakeFocus = Mount.make('TakeFocus', {}, (marker: HTMLElement) =>
	Effect.sync(() => {
		const popup = marker.parentElement?.querySelector<HTMLElement>('[role$=dialog]');
		if (popup && marker.autofocus)
			for (const element of [...popup.querySelectorAll<HTMLElement>('*'), popup])
				if ((element.tabIndex >= 0 || element === popup) && !popup.contains(document.activeElement))
					element.focus({ preventScroll: true });
		return Component.noop;
	})
);

export const PopupPortal = <Msg>(
	h: Html.H<Msg>,
	parts: Pick<DialogParts, 'open' | 'openMethod' | 'initialFocus' | 'portal'>,
	contents: () => View.Children<Msg, never>,
	shows?: string
) => {
	const { open, openMethod } = parts;
	const isTyped = () =>
		openMethod === 'keyboard' || (openMethod === null && !matchMedia('(pointer:coarse)').matches);
	return (
		parts
			.portal(h.div)
			?.children(
				contents(),
				open &&
					(shows !== undefined || isTyped()) &&
					parts.initialFocus(h.span.key(`${shows}`)).onMount(TakeFocus())
			) ?? h.el('template')
	);
};
