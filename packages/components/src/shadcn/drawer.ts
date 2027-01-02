import type { Component } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import { Drawer } from 'effect/ui/kit';
import { PopupPortal } from '../popup-portal.ts';
import { cn } from './utils.ts';
import {
	drawerContent,
	drawerOverlay,
	drawerPopup,
	drawerSwipeHandle,
	drawerViewport
} from './vega/drawer.ts';

export { Drawer };

export type DrawerParts = Component.Headless.Parts<typeof Drawer>;

export const DrawerContent = <Msg>(
	h: Html.H<Msg>,
	drawer: DrawerParts,
	options: {
		readonly class?: string;
		readonly overlay?: string;
		readonly label?: string | undefined;
	}
) =>
	drawer.content(h.div.class(drawerContent)).forward((content) =>
		PopupPortal(h, drawer, () => [
			drawer.backdrop(h.div.class(cn(drawerOverlay, options.overlay))),
			drawer
				.viewport(h.div.class(drawerViewport))
				.attr('data-modal', 'true')
				.children(
					drawer
						.popup(h.div.class(cn(drawerPopup, options.class)))
						.attrs({
							'data-slot': 'drawer-content',
							'data-swipe-axis': 'y',
							'aria-label': options.label
						})
						.children(
							h.div
								.class(drawerSwipeHandle)
								.attrs({ 'data-slot': 'drawer-swipe-handle', 'aria-hidden': 'true' }),
							content
						)
				)
		])
	);
