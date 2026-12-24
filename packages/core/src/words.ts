export const wordsOf = (name: string) => {
	const words = name.replace(/(?<=[a-z\d])(?=[A-Z])/g, ' ').toLowerCase();
	return words.charAt(0).toUpperCase() + words.slice(1);
};

export const pluralOf = (noun: string) =>
	/[^aeiou]y$/i.test(noun)
		? noun.replace(/y$/i, 'ies')
		: `${noun}${/(s|x|z|ch|sh)$/i.test(noun) ? 'es' : 's'}`;

export const singularOf = (noun: string) =>
	noun
		.replace(/ies$/i, 'y')
		.replace(/(ss|x|z|ch|sh)es$/i, '$1')
		.replace(/(?<!s)s$/i, '');

export const withArticle = (noun: string) => `${/^[aeiou]/i.test(noun) ? 'an' : 'a'} ${noun}`;
