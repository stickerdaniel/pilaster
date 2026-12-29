import * as Option from 'effect/Option';
import * as AsyncResult from 'effect/reactivity/AsyncResult';
import type { View } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import { cn } from '#repo/components/internal';
import { amountsOf } from '#repo/fields/internal';
import type { Numbers, Result, RowTrend } from './row-trends.ts';

const percent = (share: number) => `${share * 100}%`;

const Bars = <Msg>(h: Html.H<Msg>, steps: readonly number[]) => {
	const lowest = Math.min(...steps, 0);
	const height = Math.max(...steps, 0) - lowest || 1;
	return h.div
		.class('flex h-6 w-15 gap-0.75')
		.attr('aria-hidden', 'true')
		.children(
			steps.map((amount) =>
				h.span.class('relative flex-1').children(
					h.span
						.class(
							cn(
								'absolute inset-x-0',
								amount === 0
									? 'h-0.5 bg-muted-foreground/70'
									: cn('min-h-0.5 bg-chart', amount > 0 ? 'rounded-t-[1px]' : 'rounded-b-[1px]')
							)
						)
						.style({
							bottom: percent((Math.min(amount, 0) - lowest) / height),
							height: amount === 0 ? undefined : percent(Math.abs(amount) / height)
						})
				)
			)
		);
};

const TrendInRow = <Msg>(
	h: Html.H<Msg>,
	{ metric: { of, sum }, measured }: RowTrend,
	{ now, steps }: Numbers
): View.Content<Msg> => {
	const { text } = amountsOf(measured);
	const noun = sum === undefined ? ` ${now === 1 ? of.noun.one : of.noun.other}` : '';
	return h.div
		.class('flex items-center gap-3')
		.children(
			Bars(h, steps),
			h.span
				.class('tabular-nums')
				.children(
					text(now),
					h.span
						.class('sr-only')
						.children(`${noun} in 7 days, day by day: ${steps.map(text).join(', ')}`)
				)
		);
};

export const numbersIn = (
	trend: RowTrend,
	results: readonly Result[],
	skeleton: <Msg>(h: Html.H<Msg>) => View.Content<Msg>
) => {
	const each = results.flatMap(
		(result) => Option.getOrUndefined(AsyncResult.value(result))?.each ?? []
	);
	const isLost = results.some(
		(result) =>
			!AsyncResult.isInitial(result) && !(AsyncResult.isSuccess(result) && result.value.each)
	);
	return {
		...(!isLost && { again: undefined }),
		cell: <Msg>(h: Html.H<Msg>, row: { readonly id: string }) => {
			const numbers = each.find(({ id }) => id === row.id);
			if (numbers) return TrendInRow(h, trend, numbers);
			return isLost ? h.span : skeleton(h);
		}
	};
};
