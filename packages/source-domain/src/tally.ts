import * as Effect from 'effect/Effect';
import {
	lengthOf,
	type Figure,
	type ForEach,
	type Last,
	type TallyWithEach
} from '#repo/core/internal';
import type { TrendSteps } from './steps.ts';
import {
	amountIn,
	exact,
	NOTHING,
	type Amount,
	type Measure,
	type Selection,
	type Steps,
	type Table,
	type Tallied
} from './store.ts';

const MOST_PARTS = 100;

interface Asked<Field extends string> {
	readonly sum?: Field | undefined;
	readonly average?: Field | undefined;
	readonly trend?: Pick<TrendSteps, 'by' | 'steps'> | undefined;
}

const measureIn = ({ sum, average }: Asked<string>): Measure | undefined => {
	if (sum !== undefined) return { field: sum, as: 'sum' };
	return average === undefined ? undefined : { field: average, as: 'average' };
};

const together = (amounts: readonly Amount[]): Amount => ({
	count: amounts.reduce((sum, { count }) => sum + count, 0),
	held: amounts.reduce((sum, { held }) => sum + held, 0),
	sum: exact(amounts.reduce((total, { sum }) => total + sum, 0))
});

const MOST_READINGS = 200;

export const lastOf = Effect.fn(function* <Row>(
	table: Pick<Table<Row>, 'count' | 'readings'>,
	{
		selection,
		before,
		last,
		trend
	}: {
		readonly selection: Selection<Row>;
		readonly before: Selection<Row> | null;
		readonly last: Last;
		readonly trend?: Pick<TrendSteps, 'by' | 'steps'> | undefined;
	}
) {
	const asked = { ...last, by: trend?.by ?? last.by };
	const spans = trend?.steps ?? [];
	const among =
		spans.length > 0
			? { starts: spans.map(({ from }) => from) }
			: { most: trend ? MOST_READINGS : 1 };
	const [count, readings, earlier] = yield* Effect.all(
		[
			table.count(selection),
			table.readings(selection, { ...asked, among }),
			before
				? Effect.all([
						table.count(before),
						table.readings(before, { ...asked, among: { most: 1 } })
					])
				: Effect.succeed(null)
		],
		{ concurrency: 'unbounded' }
	);
	const figure: Figure = {
		now: readings.at(-1)?.amount ?? null,
		before: earlier?.[1].at(-1)?.amount ?? null,
		parts: [],
		steps:
			spans.length > 0
				? spans.map(({ from, to }) => ({
						from,
						to,
						amount: readings.find(({ at }) => from <= at && at <= to)?.amount ?? null
					}))
				: trend
					? readings.map(({ at, amount }) => ({ from: at, to: at, amount }))
					: []
	};
	return { count, before: earlier && earlier[0], parts: [], figure };
});

export const tallyOf = Effect.fn(function* <Row>(
	table: Pick<Table<Row>, 'count' | 'tally' | 'amounts'>,
	{
		selection,
		before,
		by,
		...asked
	}: {
		readonly selection: Selection<Row>;
		readonly before: Selection<Row> | null;
		readonly by: (keyof Row & string) | null;
	} & Asked<keyof Row & string>
) {
	const measure = measureIn(asked);
	const { trend } = asked;
	const amountsOf = (among: Selection<Row>, steps?: Steps) =>
		measure || steps
			? table.amounts(among, measure?.field, steps)
			: Effect.map(table.count(among), (count) => [{ count, held: 0, sum: 0 }]);
	const [tallied, earlier] = yield* Effect.all(
		[
			by === null
				? Effect.map(
						amountsOf(
							selection,
							trend && trend.steps.length > 0
								? { by: trend.by, starts: trend.steps.map(({ from }) => from) }
								: undefined
						),
						(steps) => ({ ...together(steps), parts: [], steps })
					)
				: Effect.map(table.tally(selection, by, MOST_PARTS, measure), (tallied: Tallied) => ({
						...tallied,
						steps: []
					})),
			before ? Effect.map(amountsOf(before), together) : Effect.succeed(null)
		],
		{ concurrency: 'unbounded' }
	);
	const counted = {
		count: tallied.count,
		before: earlier && earlier.count,
		parts: tallied.parts.map(({ value, count }) => ({ value, count }))
	};
	if (!measure && !trend) return counted;
	const figure: Figure = {
		now: amountIn(tallied, measure),
		before: earlier && amountIn(earlier, measure),
		parts: tallied.parts.map((part) => amountIn(part, measure)),
		steps: (trend?.steps ?? []).map((moments, step) => ({
			...moments,
			amount: amountIn(tallied.steps[step] ?? tallied, measure)
		}))
	};
	return { ...counted, figure };
});

const DAY = 86_400_000;
const WEEK = lengthOf('last 7 days');
const DAYS = Array.from({ length: WEEK / DAY }, (_, day) => day * DAY);

interface InEach<Row> {
	readonly selection: Selection<Row>;
	readonly each: ForEach;
	readonly sum?: (keyof Row & string) | undefined;
	readonly now: number;
}

export const eachAmong = <Row>(
	table: Pick<Table<Row>, 'amountsInRows'>,
	{ selection, each: { through, by, ids }, sum: field, now }: InEach<Row>
) => {
	const measure = measureIn({ sum: field });
	const steps = by === undefined ? undefined : { by, starts: DAYS.map((day) => now - WEEK + day) };
	return Effect.map(
		table.amountsInRows(selection, through, field, steps),
		(found): TallyWithEach & { readonly parts: readonly [] } => {
			const rows = Map.groupBy(found, ({ id }) => id);
			const amountsOf = (id: string) =>
				(steps?.starts ?? [0]).map(
					(_, at) => rows.get(id)?.find(({ step }) => step === at) ?? NOTHING
				);
			return {
				count: together(found).count,
				before: null,
				parts: [],
				each: ids.map((id) => {
					const amounts = amountsOf(id);
					const { sum, count } = together(amounts);
					return {
						id,
						now: measure ? sum : count,
						steps: steps ? amounts.map((amount) => (measure ? amount.sum : amount.count)) : []
					};
				})
			};
		}
	);
};

export const eachOf = <Row>(table: Pick<Table<Row>, 'amountsInRows'>, asked: InEach<Row>) => {
	const { selection, each } = asked;
	const where = {
		AND: [selection.where, { [each.through]: { in: each.ids } }]
	} as unknown as Selection<Row>['where'];
	return eachAmong(table, { ...asked, selection: { ...selection, where } });
};
