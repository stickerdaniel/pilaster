import type { Html } from 'effect/ui/html';
import { Anchor, anchorNote } from '#repo/components/internal';
import type { Extent } from './clean.ts';
import type * as Drawn from './drawn.ts';

let drawn: typeof Drawn | undefined;

export const loadMarkup = async () => {
	drawn ??= await import('./drawn.ts').catch(() => undefined);
};

export const wordsOf = (markup: string, extent: Extent = 'whole') =>
	drawn ? drawn.wordsOf(markup, extent) : markup;

const linkTo: Drawn.LinkTo = (h, href, content) => {
	const link = { href, opens: href.startsWith('mailto:') ? 'mail' : 'newTab' } as const;
	return Anchor(h, link).children(content, anchorNote(h, link));
};

export const drawMarkup = <Msg>(h: Html.H<Msg>, markup: string, extent: Extent) =>
	drawn ? drawn.drawMarkup(h, markup, extent, linkTo) : { drawn: [markup], isCut: false };
