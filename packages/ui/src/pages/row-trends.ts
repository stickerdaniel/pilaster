import * as AsyncResult from 'effect/reactivity/AsyncResult';
import type { Query } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import { cn, Skeleton } from '#repo/components/internal';
import type { AnyMetric, AnyResource, TallyWithEach } from '#repo/core';
import { countedForEach } from '#repo/core/internal';
import type { AnyBoundField } from '#repo/fields/internal';
import { queriesOf, refusalIn } from '../resource/resource-queries.ts';
import { END_GAP, type Column } from '../table/paged-table.ts';
import type * as Drawn from './trend-in-row.ts';

export interface RowTrend {
	readonly id: string;
	readonly title: string;
	readonly metric: AnyMetric;
	readonly through: string;
	readonly as: 'boolean' | undefined;
	readonly measured: AnyBoundField | undefined;
}

export type Result = Query.Result<ReturnType<typeof queriesOf<AnyResource>>['TallyRecords']>;
export type Results = {
	readonly [id in string]?: Result | ReadonlyArray<{ readonly result: Result }>;
};
export type Numbers = NonNullable<TallyWithEach['each']>[number];

let drawn: typeof Drawn | undefined;

export const loadTrends = async () => {
	drawn ??= await import('./trend-in-row.ts').catch(() => undefined);
};

const inLong = (id: string) => `${id} all`;

export const trendResults = ({ id }: RowTrend, results: Results): readonly Result[] =>
	[id, inLong(id)].flatMap((key) => {
		const found = results[key] ?? [];
		return 'length' in found ? found.map(({ result }) => result) : [found];
	});

export const isDenied = (trend: RowTrend, results: Results) =>
	trendResults(trend, results).some((result) => refusalIn(result) === 'Denied');

interface At {
	readonly props: unknown;
	readonly model: { readonly long: unknown };
}

export const rowTrendQueries = <Where extends At>(
	trends: readonly RowTrend[],
	shownTo: (at: Where) => readonly RowTrend[],
	idsIn: (at: Where) => ReadonlyArray<readonly string[]>
) =>
	Object.fromEntries(
		trends.flatMap((trend) => {
			const query = queriesOf(trend.metric.of).TallyRecords;
			const asked = (at: Where) =>
				(shownTo(at).includes(trend) ? idsIn(at) : []).flatMap((ids) =>
					ids.length > 0 ? [{ counted: countedForEach(trend.metric, trend.through, ids) }] : []
				);
			return [
				[trend.id, { query, args: (at: Where) => (at.model.long ? undefined : asked(at)[0]) }],
				[
					inLong(trend.id),
					{ queryMany: query, args: (at: Where) => (at.model.long ? asked(at) : []) }
				]
			];
		})
	);

export const rowTrendColumn = (
	trend: RowTrend,
	results: readonly Result[] = []
): Column<{ readonly id: string }, never> => {
	const { id, title, metric, as } = trend;
	const isPlain = metric.period === undefined;
	const align = as ? undefined : 'end';
	const skeleton = <Msg>(h: Html.H<Msg>) =>
		Skeleton(h, { class: cn(isPlain ? 'h-4 w-8' : 'h-6 w-24', align && 'ml-auto') });
	const isLost = results.some(
		(result) =>
			!AsyncResult.isInitial(result) &&
			!(drawn && AsyncResult.isSuccess(result) && result.value.each)
	);
	const drawnIn = drawn?.numbersIn(trend, results);
	return {
		id,
		title,
		width: Math.max(isPlain && !isLost ? 100 : 208, title.length * 8 + 16) + (align ? END_GAP : 0),
		align,
		skeleton,
		cell: (h, row) => drawnIn?.(h, row) ?? (isLost ? h.span : skeleton(h)),
		...(isLost && { again: metric.of.resourceName })
	};
};
