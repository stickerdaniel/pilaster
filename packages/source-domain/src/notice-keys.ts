export const DAY = 86_400_000;
export const SHOWN_DAYS = 90;
const LETTERS = { person: 'p', right: 'r' } as const;
export type Audience = keyof typeof LETTERS;

export const firstKeyAt = (audience: Audience, at: number) =>
	`${LETTERS[audience]}${Math.max(0, at).toString(36).padStart(9, '0')}`;

export const newKey = (audience: Audience, at: number) =>
	`${firstKeyAt(audience, at)}${crypto.randomUUID().slice(-12)}`;

export const isKey = (key: string) => /^[pr][0-9a-z]{9}[0-9a-f]{12}$/.test(key);

export const isFor = (audience: Audience) => (key: string) => key.startsWith(LETTERS[audience]);

export const newestFirst = (a: { readonly key: string }, b: { readonly key: string }) =>
	a.key.slice(1) < b.key.slice(1) ? 1 : -1;
