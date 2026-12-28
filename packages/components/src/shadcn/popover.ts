import type { Component } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import { Popover } from 'effect/ui/kit';
import { FocusTaker } from '../take-focus.ts';
import { cn } from './utils.ts';

export { Popover };

type PopoverParts = Component.Headless.Parts<typeof Popover>;

export const PopoverContent = <Msg>(
	h: Html.H<Msg>,
	popover: PopoverParts,
	options: {
		readonly class?: string;
		readonly hidesWithAnchor?: boolean;
		readonly shows?: string | undefined;
	} = {}
) =>
	popover
		.popup(
			h.div.class(
				cn(
					'flex max-h-(--available-height) flex-col rounded-md bg-popover text-sm text-popover-foreground shadow-md ring-1 ring-foreground/10 outline-hidden transition-opacity duration-100 data-ending-style:opacity-0 data-starting-style:opacity-0',
					options.class
				)
			)
		)
		.attr('data-slot', 'popover-content')
		.forward((popup) => {
			const portal = popover.portal(h.div);
			if (portal === undefined) return h.el('template');
			const box = options.hidesWithAnchor ? h.div.class('data-anchor-hidden:invisible') : h.div;
			return portal.children(
				popover.positioner(box).children(popup),
				FocusTaker(h, popover, options.shows)
			);
		});
