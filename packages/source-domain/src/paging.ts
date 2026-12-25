import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';

export class CursorRefused extends Domain.Rejection('CursorRefused') {}

export type Cell = string | number | boolean | null;

interface Position {
	readonly value: Cell;
	readonly id: string;
}

const emptied = (value: Cell) => {
	if (typeof value !== 'string') return value;
	return value === '' ? null : value.toLowerCase();
};

const print = ({ value, id }: Position) =>
	`${value ?? ''}:${id.replaceAll('%', '%25').replaceAll(':', '%3A')}`;

const READ = {
	string: (text: string) => text,
	number: (text: string) => (Number.isNaN(Number(text)) ? undefined : Number(text)),
	boolean: (text: string) => ({ true: true, false: false })[text]
};

const parse = (cursor: string, like: Exclude<Cell, null> | undefined): Position | undefined => {
	const [, text = '', id = ''] = /^(.*):([^:]+)$/s.exec(cursor) ?? [];
	if (id === '') return undefined;
	const value = text === '' ? null : READ[typeof like as keyof typeof READ]?.(text);
	return value === undefined
		? undefined
		: { value, id: id.replaceAll('%3A', ':').replaceAll('%25', '%') };
};

const orderOf = (descending: boolean) => (a: Position, b: Position) => {
	if (a.value === null || b.value === null) {
		if (a.value !== b.value) return a.value === null ? 1 : -1;
	} else if (a.value !== b.value) return a.value < b.value === descending ? 1 : -1;
	return a.id === b.id ? 0 : a.id < b.id === descending ? 1 : -1;
};

export const pagesIn = <Row extends { readonly id: string }>(
	rows: readonly Row[],
	valueOf: (row: Row) => Cell,
	descending: boolean
) => {
	const compare = orderOf(descending);
	const sorted = rows
		.map((row) => ({ row, at: { value: emptied(valueOf(row)), id: row.id } }))
		.sort((a, b) => compare(a.at, b.at));
	const cursorAt = (index: number) => {
		const at = sorted[index]?.at;
		return at ? print(at) : null;
	};
	return {
		page: Effect.fn(function* (after: string | null, take: number) {
			const position = after === null ? undefined : parse(after, sorted[0]?.at.value ?? undefined);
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
