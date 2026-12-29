import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import { orderOf, type SortPlace, type PlaceValue } from '#repo/core/internal';
import type { Kind } from './flat.ts';

export class CursorRefused extends Domain.Rejection('CursorRefused') {}

export type Cell = PlaceValue;

export const cellOf = (row: { readonly id: string }, field: string) =>
	(row as unknown as { readonly [field in string]?: Cell })[field] ?? null;

export type Position = SortPlace;

const SORTED_LENGTH = 256;

const emptied = (value: Cell) => {
	if (typeof value !== 'string') return Number.isNaN(value) ? null : value;
	return value === '' ? null : value.toLowerCase().slice(0, SORTED_LENGTH);
};

export const positionOf = (value: Cell, id: string): Position => ({ value: emptied(value), id });

export const print = ({ value, id }: Position) =>
	`${value ?? ''}:${id.replaceAll('%', '%25').replaceAll(':', '%3A')}`;

const READ = {
	string: (text: string) => text,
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

export const pagesIn = <Row extends { readonly id: string }>(
	rows: readonly Row[],
	valueOf: (row: Row) => Cell,
	descending: boolean,
	kind: Kind
) => {
	const compare = orderOf(descending);
	const sorted = rows
		.map((row) => ({ row, at: positionOf(valueOf(row), row.id) }))
		.sort((a, b) => compare(a.at, b.at));
	const cursorAt = (index: number) => {
		const at = sorted[index]?.at;
		return at ? print(at) : null;
	};
	return {
		all: sorted.map(({ row }) => row),
		page: Effect.fn(function* (after: string | null, take: number) {
			const position = after === null ? undefined : parse(after, kind);
			if (after !== null && !position) return yield* new CursorRefused();
			const start = position ? sorted.filter(({ at }) => compare(at, position) <= 0).length : 0;
			const end = start + take;
			return {
				entries: sorted.slice(start, end).map(({ row }) => row),
				previous: cursorAt(start - take - 1),
				next: end < sorted.length ? cursorAt(end - 1) : null
			};
		}),
		lastCursor: (take: number) => cursorAt(Math.floor((sorted.length - 1) / take) * take - 1)
	};
};
