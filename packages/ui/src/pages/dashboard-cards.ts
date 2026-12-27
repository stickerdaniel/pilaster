import * as Option from 'effect/Option';
import * as AsyncResult from 'effect/reactivity/AsyncResult';
import type { Query, View } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import {
	ArrowRightIcon,
	Badge,
	ChevronRightIcon,
	CircleAlertIcon,
	cn,
	Icon,
	Skeleton,
	TrendingDownIcon,
	TrendingUpIcon
} from '#repo/components/internal';
import type { AnyMetric, AnyResource, Tally } from '#repo/core';
import { refusalIn, type queriesOf } from '../resource/resource-queries.ts';

export type TallyResult = Query.Result<ReturnType<typeof queriesOf<AnyResource>>['TallyRecords']>;

type Part = Tally['parts'][number];
type Drawn<Msg> = View.Children<Msg, never>[number];

interface Card<Msg> {
	readonly metric: AnyMetric;
	readonly result: TallyResult;
	readonly isOfAnother: boolean;
	readonly href: string;
	readonly help: Drawn<Msg>;
}

interface PartsCard<Msg> extends Card<Msg> {
	readonly nameOf: (part: Part) => string;
	readonly hrefOf: (part: Part) => string | undefined;
	readonly unfolded: boolean;
	readonly onToggle: Msg;
}

const SHOWN_PARTS = 5;
const LARGE = 10_000_000;

const whole = new Intl.NumberFormat('en');
const short = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
const change = new Intl.NumberFormat('en', { style: 'percent', signDisplay: 'exceptZero' });
const share = new Intl.NumberFormat('en', { style: 'percent' });

const textOf = (count: number) => (count < LARGE ? whole : short).format(count);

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

const total = <Msg>(h: Html.H<Msg>, { metric, result }: Card<Msg>, tally: Tally | undefined) => {
	const { one, other } = metric.of.noun;
	const box = h.p.class(
		'row-start-2 flex h-8 items-baseline gap-1.5 text-2xl font-semibold tabular-nums md:h-9 md:text-3xl'
	);
	if (!tally)
		return failureOf(result) === undefined
			? box.children(Skeleton(h, { class: 'my-auto h-6 w-16' }))
			: box.class('items-center').children(failed(h, 'No answer'));
	const { count } = tally;
	const isIdle = count === 0 && metric.period === undefined;
	return box.children(
		h.span
			.class(isIdle ? 'font-normal text-muted-foreground' : '')
			.attr('title', count < LARGE ? undefined : whole.format(count))
			.children(textOf(count)),
		h.span
			.class('text-sm font-normal text-muted-foreground max-md:sr-only')
			.children(count === 1 ? one : other)
	);
};

const comparison = <Msg>(
	h: Html.H<Msg>,
	{ better }: AnyMetric,
	{ count, before }: Tally
): Drawn<Msg> => {
	if (before === null || before === 0) return false;
	const percent = Math.round(((count - before) / before) * 100);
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

const old = ({ isOfAnother }: Card<unknown>) =>
	isOfAnother ? 'opacity-50 transition-opacity delay-150' : '';

export const numberCard = <Msg>(h: Html.H<Msg>, card: Card<Msg>) => {
	const { metric, result } = card;
	const tally = Option.getOrUndefined(AsyncResult.value(result));
	const failure = failureOf(result);
	const isIdle = tally?.count === 0 && metric.period === undefined;
	const footnote = () => {
		if (failure !== undefined) return tally ? failed(h, 'Not up to date') : failure;
		if (!tally) return Skeleton(h, { class: 'h-4 w-20' });
		return `Previous ${tally.before === null ? '-' : textOf(tally.before)}`;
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
			h.div.class(cn('contents', old(card))).children(total(h, card, tally)),
			h.div
				.class(
					'col-start-2 row-start-2 self-center text-muted-foreground md:row-start-1 md:self-start'
				)
				.children(metric.period === undefined ? 'Now' : tally && comparison(h, metric, tally)),
			h.div
				.class(
					'col-span-2 row-start-3 flex items-end justify-between pt-3 text-muted-foreground md:pt-6'
				)
				.children(
					h.p.class('flex h-5 items-center').children(footnote()),
					Icon(h, ArrowRightIcon, 'size-4 shrink-0 self-center')
				)
		);
};

const LINE = 'col-span-3 grid h-7 grid-cols-subgrid items-center rounded-sm';

export const partsCard = <Msg>(h: Html.H<Msg>, card: PartsCard<Msg>) => {
	const { metric, result, nameOf, hrefOf, unfolded, onToggle } = card;
	const tally = Option.getOrUndefined(AsyncResult.value(result));
	const failure = failureOf(result);
	const { count, parts } = tally ?? { count: 0, parts: [] };
	const largest = parts[0]?.count ?? 0;
	const rest = count - parts.reduce((sum, part) => sum + part.count, 0);
	const isShort = parts.length <= SHOWN_PARTS + 1 && rest === 0;
	const shown = isShort ? parts : parts.slice(0, SHOWN_PARTS);
	const folded = parts.slice(shown.length);
	const others = count - shown.reduce((sum, part) => sum + part.count, 0);

	const number = (value: number) => h.span.class('text-right tabular-nums').children(textOf(value));

	const row = (part: Part) => {
		const [name, href] = [nameOf(part), hrefOf(part)];
		const about = `${name}: ${textOf(part.count)} (${share.format(part.count / count)})`;
		const cells = [
			h.span.class('truncate group-hover/part:underline').children(name),
			h.span
				.class('h-3')
				.children(
					h.span
						.class('block h-full min-w-0.5 rounded-r-sm bg-chart')
						.style({ width: `${(part.count / largest) * 100}%` })
				),
			number(part.count)
		];
		return h.li
			.key(`part ${part.value}`)
			.class('contents')
			.children(
				href === undefined
					? h.div.class(LINE).attr('title', about).children(cells)
					: h.a
							.class(cn(LINE, FOCUS, 'group/part underline-offset-4'))
							.attrs({ href, title: about })
							.children(cells)
			);
	};

	const remainder = (name: string) =>
		h.li
			.key('others')
			.class(cn(LINE, 'text-muted-foreground'))
			.children(h.span.class('col-span-2').children(name), number(rest));

	return h.section
		.class(cn(CARD, 'grow gap-y-0 md:basis-[calc(50%-9px)]'))
		.attr('aria-busy', card.isOfAnother ? 'true' : undefined)
		.children(
			h.div.class('group contents').children(heading(h, card, false)),
			h.div
				.class('flex items-center gap-2 text-muted-foreground')
				.children(metric.period === undefined && 'Now'),
			h.div.class(cn('contents', old(card))).children(total(h, card, tally)),
			h.ul
				.class(
					'col-span-2 mt-4 grid min-h-42 content-start gap-x-3 grid-cols-[7rem_minmax(0,1fr)_auto] md:grid-cols-[minmax(6.5rem,min(28%,14rem))_minmax(0,1fr)_auto]'
				)
				.children(
					failure !== undefined &&
						h.li
							.key('failure')
							.class('col-span-3 text-muted-foreground')
							.children(tally ? failed(h, 'Not up to date') : failure),
					tally &&
						count === 0 &&
						h.li
							.key('none')
							.class('col-span-3 text-muted-foreground')
							.children(`No ${metric.of.noun.other}`),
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
										`${folded.length}${rest > 0 ? ' or' : ''} more`,
										Icon(h, ChevronRightIcon, cn('size-3.5', unfolded && 'rotate-90'))
									),
								number(others)
							),
					unfolded && folded.map(row),
					rest > 0 && (unfolded || folded.length === 0) && remainder('Others')
				)
		);
};
