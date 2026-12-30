import { repeatedIn } from '#repo/core/internal';

export type Between = readonly [string, string];
export type Pair = readonly [string, string];

const escaped = (id: string) => id.replace(/[%:]/g, encodeURIComponent);

export const linkIdOf = ([first, second]: Pair) => `${escaped(first)}:${escaped(second)}`;

const plainIn = (part: string) => part.replaceAll('%3A', ':').replaceAll('%25', '%');

export const pairIn = (id: string): Pair | undefined => {
	const [first, second, ...others] = id.split(':').map(plainIn);
	if (first === undefined || second === undefined || others.length > 0) return undefined;
	const pair: Pair = [first, second];
	return linkIdOf(pair) === id ? pair : undefined;
};

export const linksWith = (side: 0 | 1, id: string) =>
	side === 0 ? { begins: `${escaped(id)}:`, ends: '' } : { begins: '', ends: `:${escaped(id)}` };

export const endIdOf = (field: string, id: string) => `${field}/${id}`;

export const isTwice = (between: Between) => repeatedIn(between) !== undefined;
