import type * as Domain from '@alchemy.run/domain';
import { matches } from '@alchemy.run/domain/Filter';
import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Schedule from 'effect/Schedule';
import {
	fileIn,
	fileNameIn,
	refuse,
	shownIn,
	spread,
	languagesOf,
	searchedPathsOf,
	type After,
	type Contains,
	type RecordSchema
} from '#repo/core/internal';
import type { DeletionRows, OfAggregate, OpenedTable } from './deletion-rows.ts';
import { kindOf } from './flat.ts';
import { cellOf, pagesIn, type Cell } from './paging.ts';
import type { CursorRefused } from './refusals.ts';
import type { HereRows } from './here-rows.ts';
import type { RunRows } from './run-rows.ts';

export interface TableShape<S extends RecordSchema = RecordSchema> {
	readonly name: string;
	readonly of?: OfAggregate;
	readonly schema: S;
	readonly search: readonly string[];
	readonly filters: readonly string[];
	readonly sorts: readonly string[];
	readonly by?: string;
}

interface Text {
	readonly term: string;
	readonly fields: readonly string[];
	readonly begins?: boolean;
}

export interface Related {
	readonly table: string;
	readonly where: Domain.Filter<AnyRow>;
	readonly search?: Text;
}

export interface Sought extends Text {
	readonly refers: { readonly [field in string]: readonly string[] | Related };
}

export interface Selection<Row> {
	readonly where: Domain.Filter<Row>;
	readonly search?: Sought;
	readonly contains?: { readonly [field in string]?: ReadonlyArray<Contains | null> };
}

export interface Order {
	readonly by: string;
	readonly descending: boolean;
}

export interface Write<Row> {
	readonly id: string;
	readonly row: Row | null;
	readonly stream: string;
	readonly seq: number;
}

export interface Amount {
	readonly count: number;
	readonly held: number;
	readonly sum: number;
}

export interface Group extends Amount {
	readonly value: Cell;
}

export interface Measure {
	readonly field: string;
	readonly as: 'sum' | 'average';
}

export interface InRow extends Amount {
	readonly id: string;
	readonly step: number;
}

export interface Steps {
	readonly by: string;
	readonly starts: readonly number[];
}

export interface Tallied extends Amount {
	readonly parts: readonly Group[];
}

export interface Table<Row> {
	readonly write: (writes: ReadonlyArray<Write<Row>>) => Effect.Effect<void>;
	readonly page: (
		selection: Selection<Row>,
		order: Order,
		after: After,
		take: number
	) => Effect.Effect<
		{
			readonly entries: readonly Row[];
			readonly previous: string | null;
			readonly before: string | null;
			readonly next: string | null;
		},
		CursorRefused
	>;
	readonly lastCursor: (
		selection: Selection<Row>,
		order: Order,
		take: number
	) => Effect.Effect<string | null>;
	readonly count: (selection: Selection<Row>) => Effect.Effect<number>;
	readonly find: (
		selection: Selection<Row>,
		by: string,
		take: number,
		beginning?: Sought
	) => Effect.Effect<{ readonly entries: readonly Row[]; readonly count: number }>;
	readonly tally: (
		selection: Selection<Row>,
		by: keyof Row & string,
		most: number,
		measure?: Measure
	) => Effect.Effect<Tallied>;
	readonly amounts: (
		selection: Selection<Row>,
		field?: string,
		steps?: Steps
	) => Effect.Effect<readonly Amount[]>;
	readonly amountsInRows: (
		selection: Selection<Row>,
		through: string,
		steps: Steps,
		field?: string
	) => Effect.Effect<readonly InRow[]>;
	readonly words: (
		selection: Selection<Row>,
		field: keyof Row & string
	) => Effect.Effect<readonly string[]>;
	readonly all: (selection: Selection<Row>) => Effect.Effect<readonly Row[]>;
}

interface AnyRow {
	readonly id: string;
}

type Fields = RecordSchema['fields'];

const languagesIn = (fields: Fields, field: string) => {
	const schema = fields[field];
	return (schema && languagesOf(schema)) ?? [];
};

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
		searchedPathsOf(field, fields[field]).map((path) => [path, textIn(texts[path]).toLowerCase()])
	);
};

export const termIn = (text: string) => text.trim().toLowerCase();

export const termsIn = ({ contains = {} }: Pick<Selection<never>, 'contains'>) =>
	Object.entries(contains).flatMap(([field, values]) =>
		values ? [{ field, terms: values.map((value) => value && termIn(value.contains)) }] : []
	);

const wordsIn = (row: AnyRow, field: string) => {
	const held: unknown = cellOf(row, field);
	return Array.isArray(held) ? held.map(String) : [];
};

const beginsWith = (fields: Fields, row: AnyRow, field: string, term: string) =>
	Object.values(searchedIn(fields, row, field)).some((text) => text.startsWith(term));

const holdsTerm = (fields: Fields, row: AnyRow, field: string, term: string) =>
	Object.values(searchedIn(fields, row, field)).some((text) => text.includes(term));

type RowsOf = (related: Related) => readonly AnyRow[];

const finds = (schema: Fields, rowsOf: RowsOf, { term, fields, refers, begins }: Sought) => {
	const matches = begins ? beginsWith : holdsTerm;
	const meant = Object.entries(refers).map(
		([field, related]) =>
			[field, new Set('table' in related ? rowsOf(related).map(({ id }) => id) : related)] as const
	);
	return (row: AnyRow) =>
		fields.some((field) => matches(schema, row, field, term)) ||
		meant.some(([field, ids]) => [cellOf(row, field)].flat().some((held) => ids.has(String(held))));
};

const holdsTerms = (fields: Fields, row: AnyRow, selection: Pick<Selection<never>, 'contains'>) =>
	termsIn(selection).every(({ field, terms }) => {
		const texts = Object.values(searchedIn(fields, row, field));
		return terms.some((term) =>
			term === null ? texts.every((text) => text === '') : texts.some((text) => text.includes(term))
		);
	});

export const kindIn = (fields: Fields, field: string) => {
	const schema = fields[field];
	return languagesIn(fields, field).length > 0 ? 'string' : schema && kindOf(schema);
};

export const sortKindOf = (fields: Fields, by: string) =>
	kindIn(fields, by) ?? refuse(`A list cannot be sorted by ${by}, because it holds no plain value`);

const byId = (a: AnyRow, b: AnyRow) => (a.id < b.id ? -1 : 1);

export const NOTHING: Amount = { count: 0, held: 0, sum: 0 };

export const amountIn = ({ count, held, sum }: Amount, measure?: Measure) => {
	if (!measure) return count;
	if (measure.as === 'sum') return sum;
	return held === 0 ? null : sum / held;
};

const EXACT_DIGITS = 15;

export const exact = (sum: number) => Number(sum.toPrecision(EXACT_DIGITS));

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

const sizeOf = (group: Group, measure?: Measure) => amountIn(group, measure) ?? -Infinity;

export const bySize = (measure?: Measure) => (a: Group, b: Group) => {
	const [first, second] = [sizeOf(a, measure), sizeOf(b, measure)];
	if (first !== second) return second - first;
	if (a.value === null || b.value === null) return a.value === null ? 1 : -1;
	return a.value < b.value ? -1 : 1;
};

const stepIn = (row: AnyRow, { by, starts }: Steps) => {
	const at = Number(cellOf(row, by));
	return starts.findLastIndex((start) => start <= at);
};

const memoryTable = <Row extends AnyRow>(
	{ fields }: RecordSchema,
	rowsOf: RowsOf,
	isDeleted: (id: string) => boolean
) => {
	const kept = new Map<string, { row: Row | null; readonly seen: Map<string, number> }>();
	const rowsIn = ({ where, search, contains }: Selection<Row>) => {
		const isFound = search && finds(fields, rowsOf, search);
		return [...kept.values()].flatMap(({ row }) =>
			row &&
			matches(where, row) &&
			(!isFound || isFound(row)) &&
			holdsTerms(fields, row, { contains })
				? [row]
				: []
		);
	};
	const pages = (selection: Selection<Row>, { by, descending }: Order) =>
		pagesIn(
			rowsIn(selection),
			(row) => sortedIn(fields, row, by),
			descending,
			sortKindOf(fields, by)
		);
	const table: Table<Row> = {
		write: (writes) =>
			Effect.sync(() => {
				for (const { id, row, stream, seq } of writes) {
					if (row && isDeleted(id)) continue;
					const held = kept.get(id) ?? { row: null, seen: new Map<string, number>() };
					if ((held.seen.get(stream) ?? 0) >= seq) continue;
					kept.set(id, { row, seen: held.seen.set(stream, seq) });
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
					pagesIn(among, (row) => sortedIn(fields, row, by), false, sortKindOf(fields, by)).all;
				const isFirst = beginning ? finds(fields, rowsOf, beginning) : () => false;
				const sorted = [
					...inOrder(rows.filter(isFirst)),
					...inOrder(rows.filter((row) => !isFirst(row)))
				];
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
		amountsInRows: (selection, through, steps, field) =>
			Effect.sync(() =>
				Array.from(
					Map.groupBy(rowsIn(selection), (row) => String(cellOf(row, through))),
					([id, among]) =>
						Array.from(
							Map.groupBy(among, (row) => stepIn(row, steps)),
							([step, rows]) => ({ id, step, ...amountOf(rows, field) })
						)
				).flat()
			),
		words: (selection, field) =>
			Effect.sync(() => [...new Set(rowsIn(selection).flatMap((row) => wordsIn(row, field)))]),
		all: (selection) => Effect.sync(() => rowsIn(selection).sort(byId))
	};
	return { table, rowsIn, forget: (id: string) => void kept.delete(id) };
};

export class RecordStore extends Context.Service<
	RecordStore,
	{
		readonly table: <S extends RecordSchema>(
			shape: TableShape<S>
		) => Effect.Effect<Table<S['Type']>>;
		readonly runs: RunRows;
		readonly deletions: DeletionRows;
		readonly here: HereRows;
	}
>()('source-domain/RecordStore') {
	static readonly layerMemory = Layer.effect(
		RecordStore,
		Effect.map(
			Effect.promise(() => import('./server.ts')),
			({ memoryDeletions, memoryHere, memoryRuns }) => {
				const tables = new Map<string, ReturnType<typeof memoryTable<AnyRow>>>();
				const rowsOf: RowsOf = ({ table, where, search }) =>
					tables
						.get(table)
						?.rowsIn({ where, ...(search && { search: { ...search, refers: {} } }) }) ?? [];
				const opened = new Map<string, OpenedTable>();
				const { rows, deletedFrom, isDeleted } = memoryDeletions(opened);
				return {
					deletions: rows,
					runs: memoryRuns(undefined, deletedFrom),
					here: memoryHere(),
					table: <S extends RecordSchema>({ name, schema, of }: TableShape<S>) =>
						Effect.sync(() => {
							const held =
								tables.get(name) ??
								memoryTable<AnyRow>(
									schema,
									rowsOf,
									(id) => of !== undefined && isDeleted(of.aggregate, id)
								);
							tables.set(name, held);
							if (of) opened.set(name, { ...of, forget: held.forget });
							return held.table as unknown as Table<S['Type']>;
						})
				};
			}
		)
	);
}

export const openRunRows = Effect.map(RecordStore, ({ runs }) => runs);
export const openDeletions = Effect.map(RecordStore, ({ deletions }) => deletions);
export const openHereRows = Effect.map(RecordStore, ({ here }) => here);

const WRITE_AGAIN = {
	schedule: Schedule.min([Schedule.exponential('100 millis'), Schedule.spaced('2 seconds')]).pipe(
		Schedule.upTo({ duration: '30 seconds' })
	)
};

export const openTable = <S extends RecordSchema>(shape: TableShape<S>) =>
	Effect.map(
		Effect.flatMap(RecordStore, (store) => store.table(shape)),
		(table): Table<S['Type']> => ({
			...table,
			write: (writes) =>
				table.write(writes).pipe(
					Effect.tapCause((cause) =>
						Effect.logWarning(`The table ${shape.name} took no write`, cause)
					),
					Effect.sandbox,
					Effect.retry(WRITE_AGAIN),
					Effect.catch(Effect.failCause)
				)
		})
	);
