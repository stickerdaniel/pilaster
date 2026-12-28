import * as Option from 'effect/Option';
import * as AsyncResult from 'effect/reactivity/AsyncResult';
import type { Query } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import { Skeleton } from '#repo/components/internal';
import type { AnyMetric, AnyResource, TallyWithEach } from '#repo/core';
import { countedForEach } from '#repo/core/internal';
import type { AnyBoundField } from '#repo/fields/internal';
import { queriesOf } from '../resource/resource-queries.ts';
import type { Column } from '../table/paged-table.ts';
import type * as Drawn from './trend-in-row.ts';

export interface RowTrend {
	readonly id: string;
	readonly title: string;
	readonly metric: AnyMetric;
	readonly through: string;
	readonly measured: AnyBoundField | undefined;
}

type Result = Query.Result<ReturnType<typeof queriesOf<AnyResource>>['TallyRecords']>;
export type Results = { readonly [id in string]?: Result };
export type Numbers = NonNullable<TallyWithEach['each']>[number];

let drawn: typeof Drawn | undefined;

export const loadTrends = async () => {
	drawn ??= await import('./trend-in-row.ts').catch(() => undefined);
};

export const rowTrendQueries = <Props, Page>(
	trends: readonly RowTrend[],
	shownTo: (props: Props) => readonly RowTrend[],
	idsIn: (page: Page) => readonly string[]
) =>
	Object.fromEntries(
		trends.map((trend) => [
			trend.id,
			{
				query: queriesOf(trend.metric.of).TallyRecords,
				args: ({
					props,
					queries
				}: {
					readonly props: Props;
					readonly queries: { readonly page: AsyncResult.AsyncResult<Page, unknown> };
				}) => {
					const page = Option.getOrUndefined(AsyncResult.value(queries.page));
					const ids = page ? idsIn(page) : [];
					return ids.length > 0 && shownTo(props).includes(trend)
						? { counted: countedForEach(trend.metric, trend.through, ids) }
						: undefined;
				}
			}
		])
	);

export const rowTrendColumn = (
	trend: RowTrend,
	result: Result = AsyncResult.initial()
): Column<{ readonly id: string }, never> => {
	const { id, title, metric } = trend;
	const each = Option.getOrUndefined(AsyncResult.value(result))?.each;
	const isLost =
		!AsyncResult.isInitial(result) && !(AsyncResult.isSuccess(result) && each && drawn);
	const skeleton = <Msg>(h: Html.H<Msg>) => Skeleton(h, { class: 'h-6 w-24' });
	return {
		id,
		title,
		width: Math.max(208, title.length * 8 + 16),
		...(isLost && { again: metric.of.resourceName }),
		skeleton,
		cell: (h, row) => {
			const numbers = each?.find(({ id }) => id === row.id);
			if (numbers && drawn) return drawn.TrendInRow(h, trend, numbers);
			return isLost ? h.span : skeleton(h);
		}
	};
};
