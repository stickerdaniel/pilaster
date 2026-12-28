import type { Component } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import { Drawer } from 'effect/ui/kit';
import { FocusTaker } from '../take-focus.ts';
import { cn } from './utils.ts';

export { Drawer };

type DrawerParts = Component.Headless.Parts<typeof Drawer>;

export const DrawerHandle = <Msg>(h: Html.H<Msg>) =>
	h.div.class('mx-auto mt-4 h-1.5 w-25 shrink-0 rounded-full bg-muted').attr('aria-hidden', 'true');

export const DrawerContent = <Msg>(
	h: Html.H<Msg>,
	drawer: DrawerParts,
	{ dims = true, class: extra }: { readonly dims?: boolean; readonly class?: string } = {}
) =>
	drawer
		.popup(
			h.div.class(
				cn(
					'pointer-events-auto flex max-h-full w-full translate-y-(--drawer-swipe-movement-y) flex-col overflow-hidden rounded-t-xl border-t bg-background text-sm text-foreground outline-hidden select-text motion-safe:transition-transform motion-safe:duration-300 motion-safe:ease-[cubic-bezier(0.32,0.72,0,1)] data-ending-style:translate-y-full data-starting-style:translate-y-full data-swiping:duration-0',
					extra
				)
			)
		)
		.attr('data-slot', 'drawer-content')
		.forward((popup) => {
			const portal = drawer.portal(h.div);
			if (portal === undefined) return h.el('template');
			return portal.children(
				drawer.backdrop(
					h.div.class(
						cn(
							'fixed inset-0 z-50 opacity-[calc(1-var(--drawer-swipe-progress,0))] transition-opacity duration-300 data-ending-style:opacity-0 data-starting-style:opacity-0 data-swiping:duration-0',
							dims && 'bg-black/10'
						)
					)
				),
				drawer
					.viewport(
						h.div.class(
							'pointer-events-none fixed inset-x-0 bottom-(--drawer-keyboard-inset,0px) z-50 flex h-[80dvh] max-h-[calc(100dvh-var(--drawer-keyboard-inset,0px)-0.75rem)] items-end'
						)
					)
					.children(popup),
				FocusTaker(h, drawer)
			);
		});
