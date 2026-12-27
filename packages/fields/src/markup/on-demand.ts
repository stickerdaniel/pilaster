import type { Html } from 'effect/ui/html';
import { Anchor, anchorNote } from '#repo/components/internal';
import type { Extent } from './clean.ts';
import type * as Drawn from './drawn.ts';

let drawn: typeof Drawn | undefined;

export const loadMarkup = async () => {
	drawn ??= await import('./drawn.ts').catch(() => undefined);
};

export const wordsOf = (markup: string, extent?: Extent) =>
	drawn ? drawn.wordsOf(markup, extent) : markup;

export const drawMarkup = <Msg>(h: Html.H<Msg>, markup: string, extent: Extent) =>
	drawn
		? drawn.drawMarkup(h, markup, extent, { Anchor, anchorNote })
		: { drawn: [markup], isCut: false };
