import type { Component, View } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import { PreviewCard } from 'effect/ui/kit';
import { cn } from './utils.ts';
import { hoverCardContent, hoverCardPositioner } from './vega/hover-card.ts';

export { PreviewCard };

type PreviewCardParts = Component.Headless.Parts<typeof PreviewCard>;

export const PreviewCardContent = <Msg, R>(
	h: Html.H<Msg>,
	card: PreviewCardParts,
	options: { readonly class?: string },
	...content: View.Children<Msg, R>
) =>
	(card.portal(h.div) ?? h.div).children(
		card
			.positioner(h.div.class(hoverCardPositioner))
			.attrs({ 'data-slot': 'hover-card-positioner', 'data-hides': '' })
			.children(
				card
					.popup(h.div.class(cn(hoverCardContent, options.class)))
					.attr('data-slot', 'preview-card-content')
					.children(...content)
			)
	);
