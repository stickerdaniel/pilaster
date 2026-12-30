import type { Html } from 'effect/ui/html';

const ENDING = /^(.+)(\.\w{1,5})$/s;

export const FileName = <Msg>(h: Html.H<Msg>, name: string) => {
	const [, stem, ending] = ENDING.exec(name) ?? [];
	return stem === undefined || ending === undefined
		? name
		: [stem, h.span.class('whitespace-nowrap').children(ending)];
};
