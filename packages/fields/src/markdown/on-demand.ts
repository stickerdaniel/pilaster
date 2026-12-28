import type { Html } from 'effect/ui/html';
import type * as Reader from './reader.ts';

let reader: typeof Reader | undefined;
let isLost = false;

export const loadReader = async () => {
	reader ??= await import('./reader.ts').catch(() => undefined);
	isLost = reader === undefined;
};

export const wordsOf = (text: string) => reader?.plain(text) ?? text;

export const Formatted = <Msg>(h: Html.H<Msg>, text: string) =>
	reader?.drawn(h, text) ?? (isLost ? [text] : []);
