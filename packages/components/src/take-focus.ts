import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import { Component, Mount } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import type { DialogParts } from './shadcn/dialog.ts';

const PORTAL = '[data-dialog-portal]';
const STOPS = ':is(a[href], button, input, select, textarea, summary, iframe, [tabindex])';

const isCoarse = () => matchMedia('(pointer: coarse)').matches;

const takeFocus = (portal: Element) => {
	const popup = portal.querySelector<HTMLElement>(
		`#${CSS.escape(portal.getAttribute('data-dialog-portal') ?? '')}`
	);
	if (!popup || popup.contains(document.activeElement)) return;
	const takes = (element: HTMLElement) => {
		element.focus({ preventScroll: true });
		return document.activeElement === element;
	};
	const own = [...popup.querySelectorAll<HTMLElement>(STOPS)].filter(
		(element) => element.closest(PORTAL) === portal
	);
	const marked = own.find((element) => element.autofocus);
	if (marked ? takes(marked) : own.some((element) => element.tabIndex >= 0 && takes(element)))
		return;
	takes(popup);
};

const TakeFocus = Mount.make(
	'TakeFocus',
	{ args: { open: Schema.Boolean, method: Schema.NullOr(Schema.String), shows: Schema.String } },
	(marker, _, changes) =>
		Effect.suspend(() => {
			let shown: string | undefined;
			return Stream.runForEach(changes, ({ open, method, shows }) =>
				Effect.sync(() => {
					const before = shown;
					shown = open ? shows : undefined;
					const portal = marker instanceof Element && marker.closest(PORTAL);
					if (!portal || !open || before === shows) return;
					if (before !== undefined || method === 'keyboard' || (method === null && !isCoarse()))
						takeFocus(portal);
				})
			);
		}).pipe(Effect.as(Component.noop))
);

export const FocusTaker = <Msg>(
	h: Html.H<Msg>,
	{ open, openMethod, initialFocus }: Pick<DialogParts, 'open' | 'openMethod' | 'initialFocus'>,
	shows = ''
) =>
	initialFocus(h.el('template')).forward((marker) =>
		marker.elementAttrs['autofocus'] === undefined
			? marker
			: marker.attr('autofocus', undefined).onMount(TakeFocus({ open, method: openMethod, shows }))
	);
