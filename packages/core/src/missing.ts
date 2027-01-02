import { missingText } from './unfit.ts';
import type { Field } from './field.ts';
import { inLanguage } from './languages.ts';
import { withArticle } from './words.ts';

const LISTS: { readonly [kind in string]?: string } = {
	choices: 'Choose at least one.',
	relations: 'Choose at least one.',
	tags: 'Enter at least one tag.'
};
const CHOSEN: readonly string[] = ['choice', 'relation', 'boolean'];

export const missingIn = ({ kind, title, language }: Pick<Field, 'kind' | 'title' | 'language'>) =>
	LISTS[kind] ??
	(CHOSEN.includes(kind)
		? `Choose ${withArticle(title.toLowerCase())}.`
		: missingText(inLanguage(title.toLowerCase(), language), kind));
