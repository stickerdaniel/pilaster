import { ClippedText } from '#repo/components/internal';
import { countryIn } from '#repo/core/internal';
import { pageLanguage } from './page-language.ts';
import type { FieldType } from './type.ts';

export const nameOf = (code: string) => countryIn(pageLanguage(), code) ?? code;

export const country: Pick<FieldType<string>, 'cell' | 'display' | 'text' | 'parse'> = {
	cell: (h, { value }) => ClippedText(h, nameOf(value)),
	display: (h, { value }) => h.span.children(nameOf(value)),
	text: ({ value }) => nameOf(value),
	parse: (draft) => draft || undefined
};
