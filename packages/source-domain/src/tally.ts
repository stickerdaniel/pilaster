import * as Effect from 'effect/Effect';
import type { Group, Selection, Table } from './store.ts';

const MOST_PARTS = 100;

const bySize = (a: Group, b: Group) =>
	b.count - a.count || (String(a.value) < String(b.value) ? -1 : 1);

export const tallyOf = Effect.fn(function* <Row>(
	table: Pick<Table<Row>, 'count' | 'tally'>,
	{
		selection,
		before,
		by
	}: {
		readonly selection: Selection<Row>;
		readonly before: Selection<Row> | null;
		readonly by: string | null;
	}
) {
	const [groups, earlier] = yield* Effect.all(
		[
			by === null
				? Effect.map(table.count(selection), (count): readonly Group[] => [{ value: null, count }])
				: table.tally(selection, by),
			before ? table.count(before) : Effect.succeed(null)
		],
		{ concurrency: 'unbounded' }
	);
	return {
		count: groups.reduce((sum, { count }) => sum + count, 0),
		before: earlier,
		parts: by === null ? [] : groups.toSorted(bySize).slice(0, MOST_PARTS)
	};
});
