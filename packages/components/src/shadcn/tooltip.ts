import type { Component } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import { Tooltip } from 'effect/ui/kit';
import { tooltipArrow, tooltipContent, tooltipPositioner } from './vega/tooltip.ts';

export { Tooltip };

type TooltipParts = Component.Headless.Parts<typeof Tooltip>;

export const TooltipContent = <Msg>(h: Html.H<Msg>, tooltip: TooltipParts) =>
	tooltip
		.popup(h.div.class(tooltipContent))
		.attr('data-slot', 'tooltip-content')
		.forward((popup) =>
			tooltip
				.positioner(h.div.class(tooltipPositioner))
				.attrs({ 'data-slot': 'tooltip-positioner', 'data-hides': '' })
				.children(popup.children(tooltip.arrow(h.div.class(tooltipArrow))))
		);
