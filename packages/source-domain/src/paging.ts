import * as Effect from 'effect/Effect';
import { CursorRefused } from './refusals.ts';
import { orderOf, type After, type SortPlace, type PlaceValue } from '#repo/core/internal';
import type { Kind } from './flat.ts';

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

export const cursorIn = (after: After) =>
	typeof after === 'object' ? after?.before : typeof after === 'string' ? after : undefined;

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
		page: Effect.fn(function* (after: After, take: number) {
			const cursor = cursorIn(after);
			const position = cursor === undefined ? undefined : parse(cursor, kind);
			if (cursor !== undefined && !position) return yield* new CursorRefused();
			const isUp = cursor !== undefined && cursor !== after;
			const skipped = position
				? sorted.filter(({ at }) => compare(at, position) < (isUp ? 0 : 1)).length
				: Number(after);
			const start = isUp ? Math.max(skipped - take, 0) : skipped;
			const end = isUp ? skipped : start + take;
			const entries = sorted.slice(start, end).map(({ row }) => row);
			const hasAbove = isUp ? start > 0 : after !== null && after !== 0;
			const hasBelow = isUp ? entries.length > 0 : end < sorted.length;
			return {
				entries,
				previous: entries.length > 0 || cursor === after ? cursorAt(start - take - 1) : null,
				before: hasAbove ? cursorAt(start) : null,
				next: hasBelow ? cursorAt(end - 1) : null
			};
		}),
		lastCursor: (take: number) => cursorAt(Math.floor((sorted.length - 1) / take) * take - 1)
	};
};
