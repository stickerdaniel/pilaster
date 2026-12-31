import type { Html } from 'effect/ui/html';
import { Anchor, anchorName, anchorNote, cn } from '#repo/components/internal';

type Destination = Parameters<typeof Anchor>[1];

export const OutLink = <Msg>(
	h: Html.H<Msg>,
	text: string,
	destination: Destination,
	where: 'cell' | 'page'
) =>
	Anchor(h, destination)
		.class(
			cn(
				'underline decoration-foreground/25 underline-offset-4 outline-hidden hover:decoration-foreground focus-visible:ring-3 focus-visible:ring-ring/50',
				where === 'cell'
					? 'block w-fit max-w-full min-w-0 truncate focus-visible:rounded-sm'
					: 'rounded-sm wrap-anywhere'
			)
		)
		.attrs({
			'data-slot': where === 'cell' ? 'clipped-text' : undefined,
			'aria-label': where === 'page' ? anchorName(text, destination) : undefined
		})
		.children(text, where === 'cell' && anchorNote(h, destination));
