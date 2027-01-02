import type { Component } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import { Popover } from 'effect/ui/kit';
import { PopupPortal } from '../popup-portal.ts';
import { cn } from './utils.ts';
import { popoverContent, popoverPositioner } from './vega/popover.ts';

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
		.popup(h.div.class(cn(popoverContent, options.class)))
		.attr('data-slot', 'popover-content')
		.forward((popup) =>
			PopupPortal(
				h,
				popover,
				() => [
					popover
						.positioner(h.div.class(popoverPositioner))
						.attrs({
							'data-slot': 'popover-positioner',
							'data-hides': options.hidesWithAnchor ? '' : undefined
						})
						.children(popup)
				],
				options.shows
			)
		);
