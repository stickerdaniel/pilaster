import * as Effect from 'effect/Effect';
import type { Selection, Table, Tallied } from './store.ts';

const MOST_PARTS = 100;

export const tallyOf = Effect.fn(function* <Row>(
	table: Pick<Table<Row>, 'count' | 'tally'>,
	{
		selection,
		before,
		by
	}: {
		readonly selection: Selection<Row>;
		readonly before: Selection<Row> | null;
		readonly by: (keyof Row & string) | null;
	}
) {
	const [tallied, earlier] = yield* Effect.all(
		[
			by === null
				? Effect.map(table.count(selection), (count): Tallied => ({ count, parts: [] }))
				: table.tally(selection, by, MOST_PARTS),
			before ? table.count(before) : Effect.succeed(null)
		],
		{ concurrency: 'unbounded' }
	);
	return { ...tallied, before: earlier };
});
