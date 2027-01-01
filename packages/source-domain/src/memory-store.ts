import * as Effect from 'effect/Effect';
import type { RecordSchema } from '#repo/core/internal';
import { memoryDeletions, type OpenedTable } from './deletion-rows.ts';
import { memoryHere } from './here-rows.ts';
import { memoryTable, type RowsOf } from './memory-table.ts';
import { memoryNotices } from './notice-rows.ts';
import { orLeftOut } from './pulse-part.ts';
import { memoryRuns } from './run-rows.ts';
import type { AnyRow, RecordStore, Table, TableShape } from './store.ts';

export const memoryStore = (): typeof RecordStore.Service => {
	const tables = new Map<string, ReturnType<typeof memoryTable<AnyRow>>>();
	const rowsOf: RowsOf = ({ table, where, within = {}, search }) =>
		tables
			.get(table)
			?.rowsIn({ where, within, ...(search && { search: { ...search, refers: {} } }) }) ?? [];
	const opened = new Map<string, OpenedTable>();
	const { rows, deletedFrom, isDeleted } = memoryDeletions(opened);
	let hasKeys = false;
	return {
		deletions: rows,
		runs: memoryRuns(undefined, deletedFrom),
		here: memoryHere(),
		notices: memoryNotices(),
		secretKeys: {
			stands: () => Effect.sync(() => hasKeys),
			write: () => Effect.sync(() => void (hasKeys = true))
		},
		eventsInMemory: true,
		journalOf: () => Effect.undefined,
		counts: (asked, most) =>
			Effect.forEach(asked, ({ table, selection }) =>
				orLeftOut(
					Effect.sync(() => Math.min(tables.get(table)?.rowsIn(selection).length ?? 0, most))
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
};
