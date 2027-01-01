import { matches } from '@alchemy.run/domain/Filter';
import * as Effect from 'effect/Effect';
import type { RecordSchema } from '#repo/core/internal';
import type { NamedLinks } from './deletion-rows.ts';
import { alikeOf, cellOf, positionOf } from './paging.ts';
import { deletedWith, LINK, SEQ_LENGTH } from './past-rows.ts';
import { bySize, pagesIn, searchedIn, sortKindOf, sortedIn, termsIn } from './rows-in-order.ts';
import {
	asText,
	exact,
	relatedBy,
	wordsOf,
	type Amount,
	type AnyRow,
	type Asked,
	type Order,
	type Related,
	type Selection,
	type Sought,
	type Steps,
	type Table
} from './store.ts';

const wordsIn = (row: AnyRow, field: string) => {
	const held: unknown = cellOf(row, field);
	return Array.isArray(held) ? held.map(String) : [];
};

const onceForRows = <A>(read: (row: AnyRow) => A) => {
	const kept = new WeakMap<AnyRow, A>();
	return (row: AnyRow) => {
		const held = kept.get(row);
		if (held !== undefined) return held;
		const value = read(row);
		kept.set(row, value);
		return value;
	};
};

const onceForFields = <A>(read: (row: AnyRow, field: string) => A) => {
	const kept = new Map<string, (row: AnyRow) => A>();
	return (field: string) => {
		const ofField = kept.get(field) ?? onceForRows((row) => read(row, field));
		kept.set(field, ofField);
		return ofField;
	};
};

type TextsIn = (field: string) => (row: AnyRow) => readonly string[];

export type RowsOf = (related: Related & Pick<Selection<AnyRow>, 'within'>) => readonly AnyRow[];

const meantBy = (rowsOf: RowsOf, refers: Record<string, readonly string[] | Related>) =>
	Object.entries(refers).map(
		([field, related]) =>
			[field, new Set('table' in related ? rowsOf(related).map(({ id }) => id) : related)] as const
	);

const finds = (textsIn: TextsIn, rowsOf: RowsOf, search: Sought) => {
	const { as, refers } = search;
	const texts = search.fields.map(textsIn);
	const words = wordsOf(search).map((word) => {
		const isFound = (text: string) =>
			as === 'start' ? text.startsWith(word) : text.includes(word);
		const related = Object.entries(refers).map(
			([field, each]) => [field, 'table' in each ? relatedBy(each, word, as) : each] as const
		);
		const meant = meantBy(rowsOf, Object.fromEntries(related));
		return (row: AnyRow) =>
			texts.some((textsOf) => textsOf(row).some(isFound)) ||
			meant.some(([field, ids]) =>
				[cellOf(row, field)].flat().some((held) => ids.has(String(held)))
			);
	});
	return (row: AnyRow) => words.every((holdsWord) => holdsWord(row));
};

const holdsAsked = <Row extends AnyRow>(rowsOf: RowsOf, { where, has }: Asked<Row>) => {
	const named = Object.entries(has).map(
		([name, { through, ...held }]) =>
			[name, new Set(rowsOf(held).map((row) => cellOf(row, through)))] as const
	);
	return (row: Row) => {
		const answers = Object.fromEntries(named.map(([name, ids]) => [name, ids.has(row.id)]));
		return matches(where, { ...row, ...answers });
	};
};

const holdsTerms = (textsIn: TextsIn, row: AnyRow, selection: Pick<Selection<never>, 'contains'>) =>
	termsIn(selection).every(({ field, terms }) => {
		const texts = textsIn(field)(row);
		return terms.some((term) => {
			if (typeof term === 'string') return texts.some((text) => text.includes(term));
			const isEmpty = texts.every((text) => text === '');
			return term === null ? isEmpty : !isEmpty;
		});
	});

const byId = (a: AnyRow, b: AnyRow) => (a.id < b.id ? -1 : 1);

const sumOf = (values: readonly number[]) => {
	let [sum, lost] = [0, 0];
	for (const value of values) {
		const next = sum + value;
		lost += Math.abs(sum) >= Math.abs(value) ? sum - next + value : value - next + sum;
		sum = next;
	}
	return exact(sum + lost);
};

const amountOf = (rows: readonly AnyRow[], field: string | undefined): Amount => {
	const values = rows.flatMap((row) => {
		const value = field === undefined ? null : cellOf(row, field);
		return typeof value === 'number' ? [value] : [];
	});
	return { count: rows.length, held: values.length, sum: sumOf(values) };
};

const stepAt = (at: number, starts: readonly number[]) =>
	starts.findLastIndex((start) => start <= at);

const stepIn = (row: AnyRow, { by, starts }: Steps) => stepAt(Number(cellOf(row, by)), starts);

export const memoryTable = <Row extends AnyRow>(
	{ fields }: RecordSchema,
	rowsOf: RowsOf,
	isDeleted: (id: string) => boolean
) => {
	const kept = new Map<
		string,
		{ readonly row: Row | null; readonly seen: Map<string, number>; readonly lacksPast: boolean }
	>();
	const standing = (ids: readonly string[]) =>
		Effect.sync(
			() =>
				new Map(
					ids.flatMap((id) => {
						const held = kept.get(id);
						if (!held) return [];
						const { row, seen, lacksPast } = held;
						return [[id, { row, lacksPast, seqIn: (stream: string) => seen.get(stream) ?? 0 }]];
					})
				)
		);
	const textsIn = onceForFields((row, field) => Object.values(searchedIn(fields, row, field)));
	const placesBy = onceForFields((row, by) => positionOf(sortedIn(fields, row, by), row.id));
	const isIn = ({ where, within = {} }: Pick<Selection<Row>, 'where' | 'within'>) => {
		const among = meantBy(rowsOf, within);
		return (row: Row) =>
			matches(where, row) && among.every(([field, ids]) => ids.has(String(cellOf(row, field))));
	};
	const rowsIn = ({ search, contains, either, asked, alike = {}, ...chosen }: Selection<Row>) => {
		const isChosen = isIn(chosen);
		const branches = either?.map(isIn);
		const conditions = asked?.map((each) => holdsAsked(rowsOf, each)) ?? [];
		const isFound = search && finds(textsIn, rowsOf, search);
		return [...kept.values()].flatMap(({ row }) =>
			row &&
			isChosen(row) &&
			Object.entries(alike).every(
				([field, value]) => alikeOf(cellOf(row, field)) === alikeOf(value)
			) &&
			(branches?.some((isInBranch) => isInBranch(row)) ?? true) &&
			conditions.every((isHeld) => isHeld(row)) &&
			(!isFound || isFound(row)) &&
			holdsTerms(textsIn, row, { contains })
				? [row]
				: []
		);
	};
	const pages = (selection: Selection<Row>, { by, descending }: Order) =>
		pagesIn(rowsIn(selection), placesBy(by), descending, sortKindOf(fields, by));
	const table: Table<Row> = {
		write: (writes) =>
			Effect.sync(() => {
				for (const { id, row, stream, seq, lacksPast = false } of writes) {
					const owner = row && deletedWith(row);
					if (owner && isDeleted(owner)) continue;
					const { seen, ...held } = kept.get(id) ?? {
						seen: new Map<string, number>(),
						lacksPast: false
					};
					const mended = held.lacksPast && !lacksPast ? seq : seq - 1;
					if ((seen.get(stream) ?? 0) > mended) continue;
					kept.set(id, { row, seen: seen.set(stream, seq), lacksPast });
				}
			}),
		page: (selection, order, after, take) =>
			Effect.suspend(() => pages(selection, order).page(after, take)),
		lastCursor: (selection, order, take) =>
			Effect.sync(() => pages(selection, order).lastCursor(take)),
		count: (selection) => Effect.sync(() => rowsIn(selection).length),
		find: (selection, by, take, beginning) =>
			Effect.sync(() => {
				const rows = rowsIn(selection);
				const inOrder = (among: readonly Row[]) =>
					pagesIn(among, placesBy(by), false, sortKindOf(fields, by)).all;
				const ranks = [beginning, asText(selection.search)].map((search) =>
					search ? finds(textsIn, rowsOf, search) : () => false
				);
				const ranked = Map.groupBy(rows, (row) => ranks.findIndex((isIn) => isIn(row)));
				const sorted = [0, 1, -1].flatMap((rank) => inOrder(ranked.get(rank) ?? []));
				return { entries: sorted.slice(0, take), count: rows.length };
			}),
		tally: (selection, by, most, measure) =>
			Effect.sync(() => {
				const rows = rowsIn(selection);
				const parts = Array.from(
					Map.groupBy(rows, (row) => cellOf(row, by)),
					([value, among]) => ({ value, ...amountOf(among, measure?.field) })
				);
				return {
					...amountOf(rows, measure?.field),
					parts: parts.sort(bySize(measure)).slice(0, most)
				};
			}),
		amounts: (selection, field, steps) =>
			Effect.sync(() => {
				const rows = rowsIn(selection);
				if (!steps) return [amountOf(rows, field)];
				const inStep = Map.groupBy(rows, (row) => stepIn(row, steps));
				return steps.starts.map((_, step) => amountOf(inStep.get(step) ?? [], field));
			}),
		amountsInRows: (selection, through, field, steps) =>
			Effect.sync(() =>
				Array.from(
					Map.groupBy(rowsIn(selection), (row) => String(cellOf(row, through))),
					([id, among]) =>
						Array.from(
							Map.groupBy(among, (row) => (steps ? stepIn(row, steps) : 0)),
							([step, rows]) => ({ id, step, ...amountOf(rows, field) })
						)
				).flat()
			),
		readings: (selection, { of, by, among }) =>
			Effect.sync(() => {
				const found = rowsIn(selection)
					.flatMap((row) => {
						const [at, amount] = [cellOf(row, by), cellOf(row, of)];
						return typeof at === 'number' && typeof amount === 'number'
							? [{ id: row.id, at, amount }]
							: [];
					})
					.sort((one, other) => one.at - other.at || byId(one, other));
				const newest =
					'most' in among
						? found.slice(-among.most)
						: found.filter(
								({ at }, index) =>
									stepAt(at, among.starts) !==
									stepAt(found[index + 1]?.at ?? Infinity, [...among.starts, Infinity])
							);
				return newest.map(({ at, amount }) => ({ at, amount }));
			}),
		words: (selection, field) =>
			Effect.sync(() => [...new Set(rowsIn(selection).flatMap((row) => wordsIn(row, field)))]),
		all: (selection) => Effect.sync(() => rowsIn(selection).sort(byId)),
		seen: standing,
		standing
	};
	const isPast = LINK in fields;
	const named = ({ begins, ends, field, id }: NamedLinks) =>
		[...kept].flatMap(([key, { row }]) => {
			const isMeant =
				(key.startsWith(begins) && key.endsWith(ends)) || (row && cellOf(row, field) === id);
			if (!isMeant || (isPast && !row)) return [];
			return [isPast && row ? String(cellOf(row, LINK)) : key];
		});
	const forget = (id: string) => {
		kept.delete(id);
		if (!isPast) return;
		for (const [key, { row }] of kept)
			if ((row ? deletedWith(row) : key.slice(0, -SEQ_LENGTH)) === id) kept.delete(key);
	};
	return { table, rowsIn, named, forget };
};
