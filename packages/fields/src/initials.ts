export const initialsOf = (name: string) => {
	const words = name.trim().split(/\s+/);
	const initials = [words[0], words.length > 1 ? words.at(-1) : undefined]
		.map((word) => Array.from(word ?? '')[0] ?? '')
		.join('');
	return initials.toUpperCase() || '?';
};
