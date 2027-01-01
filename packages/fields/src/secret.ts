import type { Html } from 'effect/ui/html';
import { LineInput, TextSkeleton } from './parts.ts';
import type { Entered, FieldType } from './type.ts';

export const REMOVED = '\u0000';
export const SET = 'Set';
export const TYPED = {
	type: 'password',
	autocomplete: 'new-password',
	autocapitalize: 'none',
	spellcheck: 'false'
};

const drawn = <Msg>(h: Html.H<Msg>) => h.span.children(SET);

export const secret: FieldType<string> = {
	size: 'short',
	wholeRow: true,
	width: 100,
	skeleton: TextSkeleton,
	cell: drawn,
	display: drawn,
	text: () => SET,
	told: (had, has) => (has ? (had ? 'Changed' : SET) : 'Removed'),
	input: <Msg>(h: Html.H<Msg>, entered: Entered<Msg>) => LineInput(h, entered, TYPED),
	draft: () => '',
	parse: (draft) =>
		draft === REMOVED ? (null as unknown as string) : draft === '' ? undefined : draft
};
