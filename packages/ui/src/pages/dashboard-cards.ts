import * as Option from 'effect/Option';
import * as AsyncResult from 'effect/reactivity/AsyncResult';
import type { Query, View } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import {
	ArrowRightIcon,
	Button,
	ChevronRightIcon,
	CircleAlertIcon,
	cn,
	Icon,
	Skeleton
} from '#repo/components/internal';
import type { AnyMetric, AnyResource, Figure, TallyWithFigure } from '#repo/core';
import { isFigure } from '#repo/core/internal';
import type { Amounts } from '#repo/fields/internal';
import { refusalIn, type queriesOf } from '../resource/resource-queries.ts';
import { Change, GoalBadge, GoalBar, shareOf, trendOver } from './figures.ts';
import { TrendChart } from './trend-chart.ts';

type TallyResult = Query.Result<ReturnType<typeof queriesOf<AnyResource>>['TallyRecords']>;

type Part = TallyWithFigure['parts'][number];
type Drawn<Msg> = View.Children<Msg, never>[number];

interface Card<Msg> {
	readonly metric: AnyMetric;
	readonly result: TallyResult;
	readonly isOfAnother: boolean;
	readonly href: string;
	readonly help: Drawn<Msg>;
	readonly amounts: Amounts;
	readonly onRetry: Msg;
}

interface TrendCard<Msg> extends Card<Msg> {
	readonly period: string;
}

interface PartsCard<Msg> extends Card<Msg> {
	readonly nameOf: (part: Part) => string;
	readonly hrefOf: (part: Part) => string | undefined;
	readonly colorOf: (part: Part) => string;
	readonly unfolded: boolean;
	readonly onToggle: Msg;
}

const SHOWN_PARTS = 5;

const CARD =
	'relative grid grid-cols-[minmax(0,1fr)_auto] gap-x-2 rounded-xl bg-card p-4 shadow-xs ring-1 ring-foreground/10 md:p-6';
const FOCUS = 'outline-hidden focus-visible:ring-3 focus-visible:ring-ring/50';

const failureOf = (result: TallyResult) => {
	if (!AsyncResult.isFailure(result)) return undefined;
	return refusalIn(result) ? 'The server refuses it' : 'Trying again';
};

const failed = <Msg>(h: Html.H<Msg>, text: string) =>
	h.span
		.class('flex items-center gap-1.5 text-sm font-normal text-destructive-text')
		.attr('role', 'status')
		.children(Icon(h, CircleAlertIcon, 'size-4 shrink-0'), text);

const heading = <Msg>(h: Html.H<Msg>, { metric, href, help }: Card<Msg>, stretched: boolean) =>
	h.div.class('flex items-center gap-1.5 pb-1 text-muted-foreground max-md:col-span-2').children(
		h.h2.children(
			h.a
				.class(
					cn(
						'rounded-sm underline-offset-4 outline-hidden group-hover:underline',
						stretched
							? 'after:absolute after:inset-0 after:rounded-xl focus-visible:after:ring-3 focus-visible:after:ring-ring/50'
							: FOCUS
					)
				)
				.attr('href', href)
				.children(metric.title)
		),
		help
	);

const readingOf = (metric: AnyMetric, tally: TallyWithFigure): Figure | undefined => {
	const { count, before, parts, figure } = tally;
	if (!isFigure(metric))
		return { now: count, before, parts: parts.map((part) => part.count), steps: [] };
	const isWhole = figure?.parts.length === parts.length && (!metric.trend || figure.steps[0]);
	return isWhole ? figure : undefined;
};

const stateOf = ({ metric, result }: Card<unknown>) => {
	const tally = Option.getOrUndefined(AsyncResult.value(result));
	return { tally, reading: tally && readingOf(metric, tally), failure: failureOf(result) };
};
type State = ReturnType<typeof stateOf>;

const counts = ({ sum, average }: AnyMetric) => sum === undefined && average === undefined;

const nounFor = ({ of: { noun } }: AnyMetric, count: number) =>
	count === 1 ? noun.one : noun.other;

const total = <Msg>(
	h: Html.H<Msg>,
	{ metric, amounts }: Card<Msg>,
	{ tally, reading, failure }: State,
	beside?: Drawn<Msg>
) => {
	const box = h.p.class(
		'row-start-2 flex min-h-8 items-baseline gap-1.5 text-2xl font-semibold tabular-nums md:min-h-9 md:text-3xl'
	);
	if (!tally)
		return failure === undefined
			? box.children(Skeleton(h, { class: 'my-auto h-6 w-16' }))
			: box.class('items-center').children(failed(h, 'No answer'));
	if (!reading) return box.class('items-center').children(failed(h, 'This number did not arrive'));
	const { now } = reading;
	const isIdle = now === 0 && metric.period === undefined;
	return box.children(
		h.span
			.class(isIdle ? 'font-normal text-muted-foreground' : '')
			.attr('title', now !== null && amounts.isLarge(now) ? amounts.full(now) : undefined)
			.children(now === null ? '-' : amounts.text(now)),
		counts(metric) &&
			h.span
				.class(
					cn(
						'text-sm font-normal text-muted-foreground max-md:sr-only',
						beside !== undefined && 'sr-only'
					)
				)
				.children(nounFor(metric, now ?? 0)),
		beside
	);
};

const old = ({ isOfAnother }: Card<unknown>) =>
	isOfAnother ? 'opacity-50 transition-opacity delay-150' : '';

const again = <Msg>(h: Html.H<Msg>, { onRetry }: Card<Msg>) =>
	Button(h, {
		variant: 'outline',
		size: 'sm',
		class: 'relative text-foreground',
		onPress: onRetry
	}).children('Try again');

const previous = ({ amounts }: Card<unknown>, before: number | null) =>
	`Previous ${before === null ? '-' : amounts.text(before)}`;

export const numberCard = <Msg>(h: Html.H<Msg>, card: Card<Msg>) => {
	const { metric, amounts } = card;
	const { period, goal } = metric;
	const state = stateOf(card);
	const { tally, reading, failure } = state;
	const now = reading?.now ?? 0;
	const isIdle = reading?.now === 0 && period === undefined;
	const footnote = () => {
		if (failure !== undefined) return tally ? failed(h, 'Not up to date') : failure;
		if (!tally) return Skeleton(h, { class: 'h-4 w-20' });
		if (!reading) return again(h, card);
		return goal === undefined ? previous(card, reading.before) : `of ${amounts.text(goal)}`;
	};
	const badge = () => {
		if (goal !== undefined) return reading && GoalBadge(h, now, goal);
		if (tally && !reading) return false;
		return period === undefined ? 'Now' : reading && Change(h, metric, reading);
	};
	return h.li
		.class(
			cn(
				CARD,
				'group row-span-3 mb-3 grid-rows-subgrid gap-y-0 last:odd:col-span-2 hover:bg-muted md:mb-0 md:grow md:basis-[calc(50%-9px)] md:grid-rows-[auto_auto_1fr] lg:basis-[calc(25%-13px)]',
				!isIdle && 'bg-linear-to-t from-primary/5 to-card hover:bg-none'
			)
		)
		.attr('aria-busy', card.isOfAnother ? 'true' : undefined)
		.children(
			heading(h, card, true),
			h.div.class(cn('contents', old(card))).children(total(h, card, state)),
			h.div
				.class(
					'col-start-2 row-start-2 self-center text-muted-foreground md:row-start-1 md:self-start'
				)
				.children(badge()),
			h.div
				.class(
					'col-span-2 row-start-3 flex flex-wrap content-end items-end justify-between gap-y-2 pt-3 text-muted-foreground md:pt-6'
				)
				.children(
					goal !== undefined &&
						(reading || !tally) &&
						h.div
							.class('h-1.5 basis-full')
							.children(
								reading
									? GoalBar(h, { label: metric.title, now, goal, of: `of ${amounts.text(goal)}` })
									: Skeleton(h, { class: 'h-full' })
							),
					h.p.class('flex min-h-5 items-center').children(footnote()),
					Icon(h, ArrowRightIcon, 'size-4 shrink-0 self-center')
				)
		);
};

const WIDE = 'grow content-start gap-y-0 md:basis-[calc(50%-9px)]';

export const trendCard = <Msg>(h: Html.H<Msg>, card: TrendCard<Msg>) => {
	const { metric, amounts, period } = card;
	const state = stateOf(card);
	const { tally, reading, failure } = state;
	const textOf = (amount: number | null) => {
		if (amount === null) return `no ${metric.of.noun.other}`;
		const text = amounts.text(amount);
		return counts(metric) ? `${text} ${nounFor(metric, amount)}` : text;
	};
	const chart = () => {
		if (!tally) return failure ?? Skeleton(h, { class: 'h-full' });
		if (!reading) return again(h, card);
		return TrendChart(h, {
			key: `trend ${metric.metricName}`,
			props: trendOver(reading.steps, {
				label: `${metric.title}, ${period}`,
				amounts,
				textOf
			})
		});
	};
	const beside = h.span
		.class('text-sm font-normal text-muted-foreground')
		.children(
			failure !== undefined ? failed(h, 'Not up to date') : previous(card, reading?.before ?? null)
		);
	return h.section
		.class(cn(CARD, WIDE))
		.attr('aria-busy', card.isOfAnother ? 'true' : undefined)
		.children(
			h.div.class('group contents').children(heading(h, card, false)),
			h.div.children(reading && Change(h, metric, reading)),
			h.div
				.class(cn('contents', old(card)))
				.children(
					total(h, card, state, beside),
					h.div.class('col-span-2 mt-6 h-42 text-muted-foreground').children(chart())
				)
		);
};

const LINE = 'col-span-3 grid h-7 grid-cols-subgrid items-center rounded-sm';

export const partsCard = <Msg>(h: Html.H<Msg>, card: PartsCard<Msg>) => {
	const { metric, amounts, nameOf, hrefOf, colorOf, unfolded, onToggle } = card;
	const state = stateOf(card);
	const { tally, reading, failure } = state;
	const { count, parts } = reading && tally ? tally : { count: 0, parts: [] };
	const rows = parts.map((part, index) => ({ part, amount: reading?.parts[index] ?? 0 }));
	const largest = Math.max(...rows.map(({ amount }) => amount), 0);
	const isRest = count > parts.reduce((sum, part) => sum + part.count, 0);
	const isShort = parts.length <= SHOWN_PARTS + 1 && !isRest;
	const shown = isShort ? rows : rows.slice(0, SHOWN_PARTS);
	const folded = rows.slice(shown.length);
	const isDivided = metric.average === undefined;
	const now = reading?.now ?? 0;

	const number = (text: string) => h.span.class('text-right tabular-nums').children(text);
	const beyond = (known: typeof rows) =>
		number(isDivided ? amounts.text(known.reduce((left, { amount }) => left - amount, now)) : '');

	const row = ({ part, amount }: (typeof rows)[number]) => {
		const [name, href, text] = [nameOf(part), hrefOf(part), amounts.text(amount)];
		const about = isDivided && now > 0 ? ` (${shareOf(amount, now)})` : '';
		const cells = [
			h.span.class('truncate group-hover/part:underline').children(name),
			h.span
				.class('h-3')
				.children(
					h.span
						.class(cn('block h-full min-w-0.5 rounded-r-sm', colorOf(part)))
						.style({ width: `${largest > 0 ? (Math.max(amount, 0) / largest) * 100 : 0}%` })
				),
			number(text)
		];
		const title = `${name}: ${text}${about}`;
		return h.li
			.key(`part ${part.value}`)
			.class('contents')
			.children(
				href === undefined
					? h.div.class(LINE).attr('title', title).children(cells)
					: h.a
							.class(cn(LINE, FOCUS, 'group/part underline-offset-4'))
							.attrs({ href, title })
							.children(cells)
			);
	};

	const line = (key: string, content: Drawn<Msg>) =>
		h.li.key(key).class('col-span-3 text-muted-foreground').children(content);

	return h.section
		.class(cn(CARD, WIDE))
		.attr('aria-busy', card.isOfAnother ? 'true' : undefined)
		.children(
			h.div.class('group contents').children(heading(h, card, false)),
			h.div
				.class('flex items-center gap-2 text-muted-foreground')
				.children(metric.period === undefined && 'Now'),
			h.div.class(cn('contents', old(card))).children(total(h, card, state)),
			h.ul
				.class(
					'col-span-2 mt-4 grid min-h-42 content-start gap-x-3 grid-cols-[7rem_minmax(0,1fr)_auto] md:grid-cols-[minmax(6.5rem,min(28%,14rem))_minmax(0,1fr)_auto]'
				)
				.children(
					failure !== undefined && line('failure', tally ? failed(h, 'Not up to date') : failure),
					tally && !reading && line('missing', again(h, card)),
					reading && count === 0 && line('none', `No ${metric.of.noun.other}`),
					shown.map(row),
					folded.length > 0 &&
						h.li
							.key('fold')
							.class(cn(LINE, 'text-muted-foreground'))
							.children(
								h.button
									.class(
										cn(
											FOCUS,
											'col-span-2 flex w-fit items-center gap-1 rounded-sm hover:text-foreground'
										)
									)
									.attrs({ type: 'button', 'aria-expanded': unfolded ? 'true' : 'false' })
									.on('click', onToggle)
									.children(
										`${folded.length}${isRest ? ' or' : ''} more`,
										Icon(h, ChevronRightIcon, cn('size-3.5', unfolded && 'rotate-90'))
									),
								beyond(shown)
							),
					unfolded && folded.map(row),
					isRest &&
						(unfolded || folded.length === 0) &&
						h.li
							.key('others')
							.class(cn(LINE, 'text-muted-foreground'))
							.children(h.span.class('col-span-2').children('Others'), beyond(rows))
				)
		);
};
