import type { Html } from 'effect/ui/html';
import { cn } from '#repo/components/internal';
import type { WhoIsHere } from '#repo/core/internal';
import { lateHere } from '../resource/here.ts';

export type WhoPlace = 'page' | 'paged' | 'form' | 'sheet';

const LINES: Readonly<Record<WhoPlace, string>> = {
	page: 'mt-1 -mb-2.5 min-h-5 gap-1.5',
	paged: 'mt-1 -mb-2.5 min-h-5 gap-1.5',
	form: 'pr-8',
	sheet: 'justify-center'
};

export const whoEdits = <Msg>(h: Html.H<Msg>, who: WhoIsHere, place: WhoPlace) =>
	h.p
		.attr('role', 'status')
		.class(cn('flex text-muted-foreground', LINES[place]))
		.children(...(lateHere()?.wordsOf(h, who, place) ?? []));
