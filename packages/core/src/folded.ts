const LETTERS: Readonly<Record<string, string>> = {
	ß: 'ss',
	æ: 'ae',
	œ: 'oe',
	ø: 'o',
	ł: 'l',
	đ: 'd',
	ð: 'd',
	þ: 'th',
	ħ: 'h',
	ı: 'i',
	ς: 'σ'
};

const withFewMarks = (text: string) => text.replace(/(\p{M}{30})\p{M}+/gu, '$1');

export const folded = (text: string) =>
	/\P{ASCII}/u.test(text)
		? withFewMarks(
				withFewMarks(text.replace(/[\u0300-\u036f]+/g, ''))
					.normalize('NFKD')
					.replace(/[\u0300-\u036f]/g, '')
			)
				.toLowerCase()
				.replace(/[ßæœøłđðþħıς]/g, (letter) => LETTERS[letter] ?? letter)
				.normalize('NFC')
		: text.toLowerCase();

export const wholeFirst = (typed: string) => {
	const sought = typed.trim().toLowerCase();
	const isWhole = (each: { readonly label: string }) => each.label.toLowerCase() === sought;
	return (a: { readonly label: string }, b: { readonly label: string }) =>
		Number(isWhole(b)) - Number(isWhole(a));
};

const bare = (text: string) => folded(text).replace(/[\p{P}\p{Z}]/gu, '');

export const isFoundBy = (typed: string) => {
	const sought = bare(typed);
	return (label: string) => bare(label).includes(sought);
};
