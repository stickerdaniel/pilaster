import type * as Domain from '@alchemy.run/domain';
import { matches } from '@alchemy.run/domain/Filter';
import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import type { RecordSchema } from '#repo/core';
import { pagesIn, type Cell, type CursorRefused } from './paging.ts';

export interface TableShape<S extends RecordSchema = RecordSchema> {
	readonly name: string;
	readonly schema: S;
	readonly search: readonly string[];
	readonly filters: readonly string[];
	readonly sorts: readonly string[];
}

export interface Selection<Row> {
	readonly where: Domain.Filter<Row>;
	readonly search?: {
		readonly term: string;
		readonly fields: readonly string[];
		readonly refers: { readonly [field in string]: readonly string[] };
	};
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

export interface Table<Row> {
	readonly write: (writes: ReadonlyArray<Write<Row>>) => Effect.Effect<void>;
	readonly page: (
		selection: Selection<Row>,
		order: Order,
		after: string | null,
		take: number
	) => Effect.Effect<
		{
			readonly entries: readonly Row[];
			readonly previous: string | null;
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
	readonly all: (selection: Selection<Row>) => Effect.Effect<readonly Row[]>;
}

interface AnyRow {
	readonly id: string;
}

const cellOf = (row: AnyRow, field: string) =>
	(row as unknown as { readonly [field in string]?: Cell })[field] ?? null;

const isFound = (row: AnyRow, { term, fields, refers }: NonNullable<Selection<AnyRow>['search']>) =>
	fields.some((field) =>
		String(cellOf(row, field) ?? '')
			.toLowerCase()
			.includes(term)
	) || Object.entries(refers).some(([field, ids]) => ids.includes(String(cellOf(row, field))));

const memoryTable = <Row extends AnyRow>(): Table<Row> => {
	const kept = new Map<string, { row: Row | null; readonly seen: Map<string, number> }>();
	const rowsIn = ({ where, search }: Selection<Row>) =>
		[...kept.values()].flatMap(({ row }) =>
			row && matches(where, row) && (!search || isFound(row, search)) ? [row] : []
		);
	const pages = (selection: Selection<Row>, { by, descending }: Order) =>
		pagesIn(rowsIn(selection), (row) => cellOf(row, by), descending);
	return {
		write: (writes) =>
			Effect.sync(() => {
				for (const { id, row, stream, seq } of writes) {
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
		all: (selection) => Effect.sync(() => rowsIn(selection))
	};
};

export class RecordStore extends Context.Service<
	RecordStore,
	{
		readonly table: <S extends RecordSchema>(
			shape: TableShape<S>
		) => Effect.Effect<Table<S['Type']>>;
	}
>()('source-domain/RecordStore') {
	static readonly layerMemory = Layer.sync(RecordStore, () => {
		const tables = new Map<string, Table<AnyRow>>();
		return {
			table: <S extends RecordSchema>({ name }: TableShape<S>) =>
				Effect.sync(() => {
					const table = tables.get(name) ?? memoryTable<AnyRow>();
					tables.set(name, table);
					return table as unknown as Table<S['Type']>;
				})
		};
	});
}
