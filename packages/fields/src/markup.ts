import { formattedType } from './formatted-type.ts';
import { longText } from './long-text.ts';
import { loadMarkup, wordsOf } from './markup/on-demand.ts';
import type { FieldType } from './type.ts';

export const markup: FieldType<string> = {
	...longText,
	...formattedType(
		'markup',
		(text) => wordsOf(text),
		(text) => wordsOf(text, 'start')
	),
	load: loadMarkup
};
