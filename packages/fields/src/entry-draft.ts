export type Typed = readonly [key: string, value: string];

export const typedIn = (draft: string): readonly Typed[] => (draft === '' ? [] : JSON.parse(draft));

export const draftOfTyped = (typed: readonly Typed[]) => {
	const filled = typed.filter((texts) => texts.some((text) => text.trim() !== ''));
	return filled.length === 0 ? '' : JSON.stringify(filled);
};

const isNamed =
	(name: string) =>
	([key]: Typed) =>
		key.trim() === name;

export const valueAt = (draft: string, key: string) => typedIn(draft).find(isNamed(key))?.[1];
