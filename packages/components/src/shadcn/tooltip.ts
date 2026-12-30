import type { Component } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import { Tooltip } from 'effect/ui/kit';

export { Tooltip };

type TooltipParts = Component.Headless.Parts<typeof Tooltip>;

export const TooltipContent = <Msg>(h: Html.H<Msg>, tooltip: TooltipParts) =>
	tooltip
		.popup(
			h.div.class(
				'relative w-fit max-w-xs rounded-md bg-foreground px-3 py-1.5 text-xs wrap-anywhere text-background select-text'
			)
		)
		.attr('data-slot', 'tooltip-content')
		.forward((popup) =>
			tooltip
				.positioner(
					h.div.class(
						'overflow-visible border-0 bg-transparent p-0 text-inherit data-anchor-hidden:invisible'
					)
				)
				.children(
					popup.children(
						tooltip.arrow(
							h.div.class(
								'size-2.5 rotate-45 rounded-[2px] bg-foreground data-[side=bottom]:-top-1 data-[side=right]:-left-1 data-[side=top]:-bottom-1'
							)
						)
					)
				)
		);
