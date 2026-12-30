import type * as Domain from '@alchemy.run/domain';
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
import type { RowsOf } from './memory-table.ts';
import { cellOf, type Cell } from './paging.ts';
import type { CursorRefused } from './refusals.ts';
import type { HereRows } from './here-rows.ts';
import type { NoticeRows } from './notice-rows.ts';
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
	readonly within?: { readonly [field in string]: Related };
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

export interface AnyRow {
	readonly id: string;
}

export interface CountedRows {
	readonly table: string;
	readonly selection: Selection<AnyRow>;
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

export const kindIn = (fields: Fields, field: string) => {
	const schema = fields[field];
	return languagesIn(fields, field).length > 0 ? 'string' : schema && kindOf(schema);
};

export const sortKindOf = (fields: Fields, by: string) =>
	kindIn(fields, by) ?? refuse(`A list cannot be sorted by ${by}, because it holds no plain value`);

export const NOTHING: Amount = { count: 0, held: 0, sum: 0 };

export const amountIn = ({ count, held, sum }: Amount, measure?: Measure) => {
	if (!measure) return count;
	if (measure.as === 'sum') return sum;
	return held === 0 ? null : sum / held;
};

const EXACT_DIGITS = 15;

export const exact = (sum: number) => Number(sum.toPrecision(EXACT_DIGITS));

const sizeOf = (group: Group, measure?: Measure) => amountIn(group, measure) ?? -Infinity;

export const bySize = (measure?: Measure) => (a: Group, b: Group) => {
	const [first, second] = [sizeOf(a, measure), sizeOf(b, measure)];
	if (first !== second) return second - first;
	if (a.value === null || b.value === null) return a.value === null ? 1 : -1;
	return a.value < b.value ? -1 : 1;
};

export class RecordStore extends Context.Service<
	RecordStore,
	{
		readonly table: <S extends RecordSchema>(
			shape: TableShape<S>
		) => Effect.Effect<Table<S['Type']>>;
		readonly counts: (
			asked: readonly CountedRows[],
			most: number
		) => Effect.Effect<readonly number[]>;
		readonly runs: RunRows;
		readonly deletions: DeletionRows;
		readonly here: HereRows;
		readonly notices: NoticeRows;
	}
>()('source-domain/RecordStore') {
	static readonly layerMemory = Layer.effect(
		RecordStore,
		Effect.map(
			Effect.promise(() => import('./server.ts')),
			({ memoryDeletions, memoryHere, memoryNotices, memoryRuns, memoryTable }) => {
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
					notices: memoryNotices(),
					counts: (asked, most) =>
						Effect.sync(() =>
							asked.map(({ table, selection }) =>
								Math.min(tables.get(table)?.rowsIn(selection).length ?? 0, most)
							)
						),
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
							if (of) opened.set(name, { ...of, forget: held.forget, named: held.named });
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
export const openCounts = Effect.map(RecordStore, ({ counts }) => counts);
export const openNoticeRows = Effect.map(RecordStore, ({ notices }) => notices);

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
