export interface Noun {
	readonly one: string;
	readonly other: string;
}

export const wordsOf = (name: string) => {
	const words = name
		.replace(/(?<=[a-z\d])(?=[A-Z])/g, ' ')
		.toLowerCase()
		.replace(/\bid(?=s?\b)/g, 'ID');
	return words.charAt(0).toUpperCase() + words.slice(1);
};

export const pluralOf = (noun: string) =>
	/[^aeiou]y$/i.test(noun)
		? noun.replace(/y$/i, 'ies')
		: `${noun}${/(s|x|z|ch|sh)$/i.test(noun) ? 'es' : 's'}`;

const singularOf = (noun: string) =>
	noun
		.replace(/ies$/i, 'y')
		.replace(/(ss|x|[^aeiou]z|ch|sh)es$/i, '$1')
		.replace(/(?<!s)s$/i, '');

export const isPlural = (noun: string) =>
	/s$/i.test(noun) && !/([isu]s|series|species)$/i.test(noun);

const startsWithVowelSound = (noun: string) => /^((?!eu|one|uni|use)[aeiou]|hour)/i.test(noun);

export const withArticle = (noun: string) => {
	const [head = noun] = noun.split(/ (?:at|by|for|from|in|of|on|per|to|with) /);
	return isPlural(head) ? noun : `${startsWithVowelSound(noun) ? 'an' : 'a'} ${noun}`;
};

export const nounOf = (name: string): Noun => {
	const other = wordsOf(name).toLowerCase();
	return { one: singularOf(other), other };
};
