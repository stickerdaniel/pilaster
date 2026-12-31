import * as Effect from 'effect/Effect';
import * as Schedule from 'effect/Schedule';
import type { RecordSchema } from '#repo/core/internal';
import { eachSecret, MARK } from './secret-marks.ts';
import { RecordStore, type Table, type TableShape } from './store.ts';

const keptMark = (value: unknown) =>
	value === null || value === undefined || String(value).startsWith(MARK) ? value : '';

const WRITE_AGAIN = {
	schedule: Schedule.min([Schedule.exponential('100 millis'), Schedule.spaced('2 seconds')]).pipe(
		Schedule.upTo({ duration: '30 seconds' })
	)
};

const readBy = <Row>(table: Table<Row>, read: (row: Row) => Row): Table<Row> => {
	const readAll = <Found extends { readonly entries: readonly Row[] }>(found: Found) => ({
		...found,
		entries: found.entries.map(read)
	});
	return {
		...table,
		page: (...asked) => Effect.map(table.page(...asked), readAll),
		find: (...asked) => Effect.map(table.find(...asked), readAll),
		all: (selection) => Effect.map(table.all(selection), (rows) => rows.map(read))
	};
};

export const openTable = <S extends RecordSchema>(shape: TableShape<S>) =>
	Effect.map(
		Effect.flatMap(RecordStore, (store) => store.table(shape)),
		(table): Table<S['Type']> => ({
			...readBy(table, eachSecret(keptMark)(shape.schema.fields)),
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
