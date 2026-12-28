import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import { Component, Mount, type View } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import type { DialogParts } from './shadcn/dialog.ts';

const focusIn = (popup: HTMLElement) => {
	const all = [...popup.querySelectorAll<HTMLElement>('*')];
	const marked = all.filter(({ autofocus }) => autofocus);
	const stops = all.filter(({ tabIndex }) => tabIndex >= 0);
	for (const element of [...marked, ...stops, popup])
		if (!popup.contains(document.activeElement)) element.focus({ preventScroll: true });
};

const TakeFocus = Mount.make(
	'TakeFocus',
	{ args: { always: Schema.Boolean } },
	(marker: HTMLElement, { always }) =>
		Effect.sync(() => {
			const popup = marker.parentElement?.querySelector<HTMLElement>('[role$=dialog]');
			if (popup && (always || !matchMedia('(pointer:coarse)').matches)) focusIn(popup);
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
	const always = openMethod === 'keyboard' || shows !== undefined;
	return (
		parts
			.portal(h.div)
			?.children(
				contents(),
				open &&
					(always || openMethod === null) &&
					parts
						.initialFocus(h.span)
						.forward(({ elementAttrs }) =>
							elementAttrs['autofocus'] === undefined
								? h.span
								: h.span.key(`${shows}`).onMount(TakeFocus({ always }))
						)
			) ?? h.el('template')
	);
};
