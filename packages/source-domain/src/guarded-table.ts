import * as Effect from 'effect/Effect';
import * as Schedule from 'effect/Schedule';
import { isMark, type RecordSchema } from '#repo/core/internal';
import { eachSecret } from './secret-marks.ts';
import { RecordStore, type Table, type TableShape } from './store.ts';

const keptMark = (value: unknown) =>
	value === null || value === undefined || isMark(String(value)) ? value : '';

const WRITE_AGAIN = {
	schedule: Schedule.min([Schedule.exponential('100 millis'), Schedule.spaced('2 seconds')]).pipe(
		Schedule.upTo({ duration: '30 seconds' })
	)
};

const guardedTable = <S extends RecordSchema>(
	{ name, schema }: TableShape<S>,
	table: Table<S['Type']>
): Table<S['Type']> => {
	const read = eachSecret(keptMark)(schema.fields);
	const readAll = <Found extends { readonly entries: ReadonlyArray<S['Type']> }>(found: Found) => ({
		...found,
		entries: found.entries.map(read)
	});
	return {
		...table,
		page: (...asked) => Effect.map(table.page(...asked), readAll),
		find: (...asked) => Effect.map(table.find(...asked), readAll),
		all: (selection) => Effect.map(table.all(selection), (rows) => rows.map(read)),
		write: (writes) =>
			table.write(writes).pipe(
				Effect.tapCause((cause) => Effect.logWarning(`The table ${name} took no write`, cause)),
				Effect.sandbox,
				Effect.retry(WRITE_AGAIN),
				Effect.catch(Effect.failCause)
			)
	};
};

export const openTable = <S extends RecordSchema>(shape: TableShape<S>) =>
	Effect.map(
		Effect.flatMap(RecordStore, ({ table }) => table(shape)),
		(table) => guardedTable(shape, table)
	);
