import { folded, type After, type PlaceValue, type SortPlace } from '#repo/core/internal';
import type { Kind } from './flat.ts';

export type Cell = PlaceValue;

export const cellOf = (row: { readonly id: string }, field: string) =>
	(row as unknown as { readonly [field in string]?: Cell })[field] ?? null;

export type Position = SortPlace;

const SORTED_LENGTH = 256;

const emptied = (value: Cell) => {
	if (typeof value !== 'string') return Number.isNaN(value) ? null : value;
	return folded(value).slice(0, SORTED_LENGTH) || null;
};

export const ALIKE_LENGTH = 120;

export const LAST_LETTER = '\u{10FFFF}';

export const alikeOf = (value: Cell) => {
	const key = emptied(typeof value === 'string' ? value.trim() : value);
	return typeof key === 'string'
		? [...key.replaceAll(LAST_LETTER, '').trim()].slice(0, ALIKE_LENGTH).join('')
		: key;
};

export const positionOf = (value: Cell, id: string): Position => ({ value: emptied(value), id });

export const cursorIn = (after: After) =>
	typeof after === 'object' ? after?.before : typeof after === 'string' ? after : undefined;

export const print = ({ value, id }: Position) =>
	`${value ?? ''}:${id.replaceAll('%', '%25').replaceAll(':', '%3A')}`;

const READ = {
	string: folded,
	number: (text: string) => (Number.isNaN(Number(text)) ? undefined : Number(text)),
	boolean: (text: string) => ({ true: true, false: false })[text]
};

export const parse = (cursor: string, kind: Kind): Position | undefined => {
	const [, text = '', id = ''] = /^(.*):([^:]+)$/s.exec(cursor) ?? [];
	if (id === '') return undefined;
	const value = text === '' ? null : READ[kind](text);
	return value === undefined
		? undefined
		: { value, id: id.replaceAll('%3A', ':').replaceAll('%25', '%') };
};
