import * as Effect from 'effect/Effect';
import {
	fileIn,
	fileNameIn,
	folded,
	isPresent,
	orderOf,
	refuse,
	searchedPathsOf,
	shownIn,
	spread,
	type After
} from '#repo/core/internal';
import type { Kind } from './flat.ts';
import { cellOf, cursorIn, parse, positionOf, print, type Cell } from './paging.ts';
import { CursorRefused } from './refusals.ts';
import {
	amountIn,
	kindIn,
	languagesIn,
	termIn,
	type AnyRow,
	type Fields,
	type Group,
	type Measure,
	type Selection
} from './store.ts';

export const sortedIn = (fields: Fields, row: AnyRow, field: string): Cell => {
	const languages = languagesIn(fields, field);
	const value = cellOf(row, field);
	return languages.length === 0 ? value : (shownIn(languages, value)?.text ?? null);
};

const textIn = (value: unknown): string => {
	if (Array.isArray(value)) return value.map(textIn).join('\n');
	return value instanceof Object ? textIn(Object.values(value)) : String(value ?? '');
};

export const searchedIn = (fields: Fields, row: AnyRow, field: string) => {
	const cell = cellOf(row, field);
	const read = fileIn(fields[field]) ? fileNameIn(cell) : cell;
	const texts = spread(fields, { [field]: read });
	return Object.fromEntries(
		searchedPathsOf(field, fields[field]).map((path) => [path, folded(textIn(texts[path]))])
	);
};

export const termsIn = ({ contains = {} }: Pick<Selection<never>, 'contains'>) =>
	Object.entries(contains).flatMap(([field, values]) =>
		values
			? [
					{
						field,
						terms: values.map((value) =>
							value === null || isPresent(value) ? value : termIn(value.contains)
						)
					}
				]
			: []
	);

export const sortKindOf = (fields: Fields, by: string) =>
	kindIn(fields, by) ?? refuse(`A list cannot be sorted by ${by}, because it holds no plain value`);

const sizeOf = (group: Group, measure?: Measure) => amountIn(group, measure) ?? -Infinity;

export const bySize = (measure?: Measure) => (a: Group, b: Group) => {
	const [first, second] = [sizeOf(a, measure), sizeOf(b, measure)];
	if (first !== second) return second - first;
	if (a.value === null || b.value === null) return a.value === null ? 1 : -1;
	return a.value < b.value ? -1 : 1;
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
