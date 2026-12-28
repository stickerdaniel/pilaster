import type { Component, View } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import { PreviewCard } from 'effect/ui/kit';

export { PreviewCard };

type PreviewCardParts = Component.Headless.Parts<typeof PreviewCard>;

export const PreviewCardContent = <Msg, R>(
	h: Html.H<Msg>,
	card: PreviewCardParts,
	...content: View.Children<Msg, R>
) =>
	(card.portal(h.div) ?? h.div).children(
		card.positioner(h.div.class('data-anchor-hidden:invisible')).children(
			card
				.popup(
					h.div.class(
						'w-76 rounded-md border bg-popover p-3 text-sm text-popover-foreground shadow-md outline-hidden'
					)
				)
				.attr('data-slot', 'preview-card-content')
				.children(...content)
		)
	);
