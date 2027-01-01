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

export const folded = (text: string) =>
	/\P{ASCII}/u.test(text)
		? text
				.normalize('NFKD')
				.replace(/[\u0300-\u036f]/g, '')
				.toLowerCase()
				.replace(/[ßæœøłđðþħıς]/g, (letter) => LETTERS[letter] ?? letter)
				.normalize('NFC')
		: text.toLowerCase();

const bare = (text: string) => folded(text).replace(/[\p{P}\p{Z}]/gu, '');

export const isFoundBy = (typed: string) => {
	const sought = bare(typed);
	return (label: string) => bare(label).includes(sought);
};
