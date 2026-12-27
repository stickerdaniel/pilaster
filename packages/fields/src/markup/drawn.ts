import type { View } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import { clean, wordsIn, type Extent, type Part } from './clean.ts';

const NO_TEXT = 'No text to show';

export const wordsOf = (markup: string, extent: Extent) => {
	const { parts, isCut } = clean(markup, extent);
	const words = wordsIn(parts);
	if (isCut && extent === 'start') return `${words}…`;
	return words || NO_TEXT;
};

type Drawing<Msg> = View.Children<Msg, never>[number];

export type LinkTo = <Msg>(
	h: Html.H<Msg>,
	href: string,
	content: ReadonlyArray<Drawing<Msg>>
) => View.Content<Msg>;

const drawnAs = <Msg>(
	h: Html.H<Msg>,
	parts: readonly Part[],
	linkTo: LinkTo
): ReadonlyArray<Drawing<Msg>> =>
	parts.map((part) => {
		if (typeof part === 'string') return part;
		const { tag, href, parts } = part;
		if (tag === 'br' || tag === 'hr') return h[tag];
		const content = drawnAs(h, parts, linkTo);
		return href === undefined
			? (h[tag] as typeof h.div).children(content)
			: linkTo(h, href, content);
	});

export const drawMarkup = <Msg>(h: Html.H<Msg>, markup: string, extent: Extent, linkTo: LinkTo) => {
	const { parts, isCut } = clean(markup, extent);
	const isBare = !isCut && wordsIn(parts) === '';
	const drawn = isBare
		? [h.p.class('text-muted-foreground').children(NO_TEXT)]
		: drawnAs(h, parts, linkTo);
	return { drawn, isCut };
};
