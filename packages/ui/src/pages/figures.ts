import type { Html } from 'effect/ui/html';
import {
	Badge,
	Icon,
	Progress,
	TrendingDownIcon,
	TrendingUpIcon,
	cn
} from '#repo/components/internal';
import type { AnyMetric, Figure } from '#repo/core';
import { dayAndTime, dayOfYear, daysIn, type Amounts } from '#repo/fields/internal';
import type { TrendProps } from './trend-chart.ts';

const DAY = 86_400_000;
const NICE = [1, 1.2, 1.6, 2, 3, 4, 6, 8, 10];

const change = new Intl.NumberFormat('en', { style: 'percent', signDisplay: 'exceptZero' });
const share = new Intl.NumberFormat('en', { style: 'percent' });

export const Change = <Msg>(
	h: Html.H<Msg>,
	{ better }: Pick<AnyMetric, 'better'>,
	{ now, before }: Pick<Figure, 'now' | 'before'>
) => {
	if (now === null || before === null || before <= 0) return false;
	const percent = Math.round(((now - before) / before) * 100);
	const isGood = percent > 0 === (better === 'more');
	const isPlain = percent === 0 || better === undefined;
	return Badge(h, { variant: 'outline' }).children(
		h.span
			.class(cn('contents', !isPlain && (isGood ? 'text-success-text' : 'text-destructive-text')))
			.children(
				percent !== 0 && Icon(h, percent > 0 ? TrendingUpIcon : TrendingDownIcon, 'size-3'),
				change.format(percent / 100),
				!isPlain && h.span.class('sr-only').children(isGood ? ' (better)' : ' (worse)')
			)
	);
};

export const shareOf = (part: number, whole: number) => share.format(part / whole);

const reached = (now: number, goal: number) => share.format(Math.floor((now / goal) * 100) / 100);

export const GoalBadge = <Msg>(h: Html.H<Msg>, now: number, goal: number) =>
	Badge(h, { variant: 'outline' }).children(reached(now, goal));

export const GoalBar = <Msg>(
	h: Html.H<Msg>,
	{
		label,
		now,
		goal,
		of
	}: {
		readonly label: string;
		readonly now: number;
		readonly goal: number;
		readonly of: string;
	}
) =>
	Progress(h, {
		label,
		value: now,
		max: goal,
		text: `${reached(now, goal)} ${of}`,
		color: 'bg-chart'
	});

const niceOver = (amount: number, parts: number) => {
	if (amount <= 0) return 0;
	const power = 10 ** Math.floor(Math.log10(amount));
	const isFine = (each: number) => power !== 1 || each % parts === 0;
	return power * (NICE.find((each) => isFine(each) && each * power >= amount) ?? 10);
};

const spreadOver = (count: number) => {
	const last = count - 1;
	if (last < 1) return [0];
	const gaps = [4, 3].find((each) => last % each === 0) ?? Math.min(last, 4);
	return Array.from({ length: gaps + 1 }, (_, gap) => Math.round((gap * last) / gaps));
};

const isReading = ({ from, to }: Figure['steps'][number]) => from === to;

const stepIn = (steps: Figure['steps']) => {
	const longest = Math.max(...steps.map(({ from, to }) => to - from));
	if (longest < 1.5 * DAY) return 'day';
	return longest < 8 * DAY ? 'week' : 'month';
};

export const trendOver = (
	steps: Figure['steps'],
	{
		label,
		amounts,
		textOf,
		narrow = false
	}: {
		readonly label: string;
		readonly amounts: Amounts;
		readonly textOf: (amount: number | null) => string;
		readonly narrow?: boolean;
	}
): TrendProps => {
	const parts = narrow ? 1 : 2;
	const known = steps.flatMap(({ amount }) => amount ?? []);
	const bottom = 0 - niceOver(-Math.min(...known, 0), parts);
	const top = niceOver(Math.max(...known, 0), parts) || (bottom === 0 ? parts : 0);
	const between = bottom < 0 && top > 0 ? [0] : narrow ? [] : [(bottom + top) / 2];
	const isEach = steps.every(isReading);
	const names = daysIn(steps.flatMap(({ from, to }) => [from, to]));
	return {
		label: `${label}, ${isEach ? 'each reading' : `per ${stepIn(steps)}`}`,
		bottom,
		top,
		bars: steps.map(({ from: at, amount }, index) => {
			const [from, to] = names.slice(2 * index);
			const during = from === to ? from : `${from} to ${to}`;
			return { amount, text: `${isEach ? dayAndTime(at) : during}, ${textOf(amount)}` };
		}),
		ticks: [bottom, ...between, top].map((value) => ({
			at: (value - bottom) / (top - bottom),
			text: amounts.tick(value)
		})),
		days: narrow
			? [
					{ at: 0, text: dayOfYear(steps[0]?.from ?? 0) },
					{ at: 1, text: dayOfYear(steps.at(-1)?.to ?? 0) }
				]
			: spreadOver(steps.length).map((index) => ({
					at: (index + 0.5) / steps.length,
					text: dayOfYear(steps[index]?.from ?? 0)
				}))
	};
};
