import type { View } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import type { Anchor, anchorNote } from '#repo/components/internal';
import { clean, wordsIn, type Extent, type Part } from './clean.ts';

const NO_TEXT = 'No text to show';

const cleaned = (markup: string, extent: Extent): ReturnType<typeof clean> => {
	try {
		return clean(markup, extent);
	} catch (error) {
		console.error('A text with markup stays plain', error);
		return { parts: [markup], isCut: false };
	}
};

export const wordsOf = (markup: string, extent: Extent = 'whole') => {
	const { parts, isCut } = cleaned(markup, extent);
	const words = wordsIn(parts);
	if (isCut && extent === 'start') return `${words}…`;
	return words || NO_TEXT;
};

type Drawing<Msg> = View.Children<Msg, never>[number];

export interface Links {
	readonly Anchor: typeof Anchor;
	readonly anchorNote: typeof anchorNote;
}

const drawnAs = <Msg>(
	h: Html.H<Msg>,
	parts: readonly Part[],
	links: Links
): ReadonlyArray<Drawing<Msg>> =>
	parts.map((part) => {
		if (typeof part === 'string') return part;
		const { tag, href, parts } = part;
		if (tag === 'br' || tag === 'hr') return h[tag];
		const content = drawnAs(h, parts, links);
		if (href === undefined) return (h[tag] as typeof h.div).children(content);
		const link = { href, opens: href.startsWith('mailto:') ? 'mail' : 'newTab' } as const;
		return links.Anchor(h, link).children(content, links.anchorNote(h, link));
	});

export const drawMarkup = <Msg>(h: Html.H<Msg>, markup: string, extent: Extent, links: Links) => {
	const { parts, isCut } = cleaned(markup, extent);
	const isBare = !isCut && wordsIn(parts) === '';
	const drawn = isBare
		? [h.p.class('text-muted-foreground').children(NO_TEXT)]
		: drawnAs(h, parts, links);
	return { drawn, isCut };
};
