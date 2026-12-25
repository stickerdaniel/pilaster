import * as Effect from 'effect/Effect';
import { CursorRefused } from './queries.ts';

interface Row {
	readonly id: string;
}

interface Position extends Row {
	readonly value: string | number;
}

const order = (a: Position, b: Position) => {
	if (a.value !== b.value) return a.value < b.value ? -1 : 1;
	return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
};

const parse = (cursor: string, isNumber: boolean): Position | undefined => {
	const [, text = '', id = ''] = /^(.*):([^:]+)$/.exec(cursor) ?? [];
	const value = isNumber ? Number(text || NaN) : text;
	return id === '' || Number.isNaN(value) ? undefined : { value, id };
};

export const pagesIn = <Each extends Row>(
	rows: readonly Each[],
	valueOf: (row: Each) => Position['value'],
	descending: boolean
) => {
	const compare = (a: Position, b: Position) => order(a, b) * (descending ? -1 : 1);
	const sorted = rows
		.map((row) => ({ row, at: { value: valueOf(row), id: row.id } }))
		.sort((a, b) => compare(a.at, b.at));
	const cursorAt = (index: number) => {
		const at = sorted[index]?.at;
		return at ? `${at.value}:${at.id}` : null;
	};
	return {
		page: Effect.fn(function* (after: string | null, take: number) {
			const isNumber = typeof sorted[0]?.at.value !== 'string';
			const position = after === null ? undefined : parse(after, isNumber);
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
