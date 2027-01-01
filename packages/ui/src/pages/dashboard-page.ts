import * as Equal from 'effect/Equal';
import * as Option from 'effect/Option';
import * as AsyncResult from 'effect/reactivity/AsyncResult';
import * as Schema from 'effect/Schema';
import { Command, Head, Router, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { BAR_COLORS, Select } from '#repo/components/internal';
import {
	askedBy,
	countedBy,
	daysDuring,
	isFigure,
	isNamed,
	isPeriod,
	lengthOf,
	measuredBy,
	narrowingIn,
	samePointBefore,
	type AnyMetric,
	type Period
} from '#repo/core/internal';
import { amountsOf, daysIn } from '#repo/fields/internal';
import { readAt } from '../action/changes.ts';
import { RefreshRows } from '../resource/panel-queries.ts';
import { todayOf } from '../filters/filter-days.ts';
import { queriesOf, refusalIn } from '../resource/resource-queries.ts';
import { numberCard, partsCard, trendCard } from './dashboard-cards.ts';
import type { Board, Setup } from './kit.ts';
import { metricHelp } from './metric-help.ts';
import { HEADING, message, PAGE } from './parts.ts';
import { dashboardTo, routeTo, RouteValue } from './routes.ts';
import { shortListOf } from './short-list.ts';

export const DashboardProps = Schema.Struct({
	route: RouteValue,
	person: Schema.String,
	title: Schema.String
});
export type DashboardProps = typeof DashboardProps.Type;

const DashboardMessage = UiSchema.TaggedEnum({
	PickedPeriod: { period: Schema.String },
	ToggledParts: { metric: Schema.String },
	AskedAgain: { resource: Schema.String },
	OpenedHelp: { metric: Schema.String },
	ClosedHelp: {}
});

const DAY = 86_400_000;

const wordsFor = (period: Period) => period.charAt(0).toUpperCase() + period.slice(1);

const noonOf = (day: string) => Date.parse(`${day}T12:00`);

const endsOf = (period: Period, at: number, isInDays: boolean) => {
	if (isNamed(period)) {
		const today = todayOf(at);
		const own = daysDuring(period, today);
		const before = daysDuring(period, samePointBefore(period, today).day);
		return [before.from, before.to, own.from, own.to].map(noonOf);
	}
	const length = lengthOf(period);
	const own = isInDays ? DAY : 0;
	const start = at - length + own;
	return [start - length, start - own, start, at];
};

const spansOf = (period: Period, at: number, isInDays: boolean) => {
	const [before = '', last = '', first = '', end = ''] = daysIn(endsOf(period, at, isInDays));
	const between = (from: string, to: string) => (from === to ? from : `${from} to ${to}`);
	return `${between(first, end)} compared with ${between(before, last)}`;
};

const isWaiting = (metric: AnyMetric) =>
	metric.period === undefined && metric.by === undefined && !isFigure(metric);

const hasPeriod = (metrics: readonly AnyMetric[]) =>
	metrics.some(({ period }) => period !== undefined);

export const dashboardPageOf = (setup: Setup, boards: readonly Board[]) => {
	const { bound, routes } = setup;
	const Heading = Html.ref('DashboardHeading', 'h1');

	const shownTo = (person: string) =>
		boards.flatMap((board) => {
			const [metrics, lists] = [board.metricsFor(person), board.listsFor(person)];
			return metrics.length + lists.length > 0 ? [{ board, metrics, lists }] : [];
		});

	const shortLists = new Map(
		boards.flatMap(({ lists }) =>
			lists.map((each) => [each.name, shortListOf(setup, each)] as const)
		)
	);

	const isAt = ({ route }: DashboardProps, { tag }: Board) => route._tag === tag;

	const periodIn = ({ route }: DashboardProps, { startsWith }: Board) => {
		const { period } = route.search;
		return isPeriod(period) ? period : startsWith;
	};

	const keyOf = ({ dashboardName }: Board, { metricName }: AnyMetric) =>
		`${dashboardName}.${metricName}`;

	const queries = Object.fromEntries(
		boards.flatMap((board) =>
			board.metrics.map((metric) => [
				keyOf(board, metric),
				{
					query: queriesOf(metric.of).TallyRecords,
					args: ({ props }: { readonly props: DashboardProps }) => {
						const metrics = board.metricsFor(props.person);
						return metrics.includes(metric) && (isAt(props, board) || metrics.every(isWaiting))
							? { counted: countedBy(metric, periodIn(props, board)) }
							: undefined;
					}
				}
			])
		)
	);

	const listHref = ({ of }: AnyMetric, filters: object) =>
		routes.print(routes.make(routeTo(of.resourceName, 'list', { search: { ...filters } })));

	return Html.component({
		name: 'Dashboard',
		props: DashboardProps,
		model: Schema.Struct({
			unfolded: Schema.Array(Schema.String),
			help: Schema.NullOr(Schema.String)
		}),
		message: DashboardMessage,
		queries
	}).make({
		init: () => ({ unfolded: [], help: null }),
		update: {
			PickedPeriod: ($, { period }) =>
				$.run(Router.patchSearch(routes, $.props.route, { period }).pipe(Command.asNoop)),
			ToggledParts: ($, { metric }) =>
				$.evolve({
					unfolded: (unfolded) =>
						unfolded.includes(metric)
							? unfolded.filter((each) => each !== metric)
							: [...unfolded, metric]
				}),
			AskedAgain: ($, { resource }) => $.run(RefreshRows.make({ resource }).pipe(Command.asNoop)),
			OpenedHelp: ($, { metric }) => $.evolve({ help: () => metric }),
			ClosedHelp: ($) => $.evolve({ help: () => null })
		},
		head: ({ props }) => [Head.title(boards.find((board) => isAt(props, board))?.title ?? '')],
		view: (h, { unfolded, help: helped }) => {
			const { person, title } = h.props;
			const resultOf = (board: Board, metric: AnyMetric) =>
				h.queries[keyOf(board, metric)] ?? AsyncResult.initial();
			const shown = shownTo(person).flatMap(({ board, metrics, lists }) => {
				const seen = metrics.filter((metric) => refusalIn(resultOf(board, metric)) !== 'Denied');
				return seen.length + lists.length > 0 ? [{ board, metrics: seen, lists }] : [];
			});
			const asked = h.props.route.search['period'];

			const countOf = ({ board, metrics }: (typeof shown)[number]) => {
				const counts = metrics.map((metric) =>
					Option.map(AsyncResult.value(resultOf(board, metric)), ({ count }) => count)
				);
				return Option.map(Option.all(counts), (all) => all.reduce((sum, count) => sum + count, 0));
			};

			const tab = (each: (typeof shown)[number]) => {
				const { board, metrics } = each;
				const search = hasPeriod(metrics) && isPeriod(asked) && board.periods.includes(asked);
				return h.a
					.key(board.tag)
					.class(
						'flex shrink-0 gap-1.5 rounded-t-sm px-2 pt-1 pb-2.5 font-medium text-foreground/60 outline-hidden hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset aria-[current=page]:text-foreground aria-[current=page]:shadow-[inset_0_-2px_0_var(--foreground)]'
					)
					.attrs({
						href: routes.print(routes.make(dashboardTo(board, search ? { period: asked } : {}))),
						'aria-current': isAt(h.props, board) ? 'page' : undefined
					})
					.children(
						board.title,
						metrics.length > 0 &&
							metrics.every(isWaiting) &&
							h.span.class('min-w-[1ch] tabular-nums').children(
								Option.match(countOf(each), {
									onNone: () => '',
									onSome: (count) => count.toLocaleString('en')
								})
							)
					);
			};

			const tabs = () =>
				h.nav
					.class('flex basis-full gap-1 overflow-x-auto border-b outline-hidden')
					.attrs({ 'aria-label': 'Dashboards', tabindex: '-1' })
					.children(shown.map(tab));

			const current = shown.find(({ board }) => isAt(h.props, board));
			if (!current) {
				const denial = 'You do not have the right to see these numbers.';
				return message(h, Heading, title, denial, shown.length > 0 ? tabs() : undefined);
			}

			const { board, metrics: seen, lists } = current;
			const period = periodIn(h.props, board);
			const times = seen
				.map((metric) => readAt(resultOf(board, metric)))
				.filter((time) => Number.isFinite(time));

			const cardOf = (metric: AnyMetric) => {
				const counted = countedBy(metric, period);
				const result = resultOf(board, metric);
				const measured = measuredBy(metric);
				return {
					metric,
					result,
					isOfAnother: Option.exists(
						AsyncResult.value(result),
						(tally) => !Equal.equals(tally.counted, counted)
					),
					href: listHref(metric, askedBy(metric, period)),
					help: metricHelp(h, metric, {
						open: helped === metric.metricName,
						onOpen: DashboardMessage.OpenedHelp({ metric: metric.metricName }),
						onClose: DashboardMessage.ClosedHelp()
					}),
					amounts: amountsOf(measured === undefined ? undefined : bound.field(metric.of, measured)),
					onRetry: DashboardMessage.AskedAgain({ resource: metric.of.resourceName })
				};
			};

			const numbers = seen.filter(({ by, trend }) => by === undefined && !trend);
			const trends = seen.filter(({ trend }) => trend);
			const inParts = seen.flatMap((metric) =>
				metric.by === undefined ? [] : [{ metric, by: metric.by }]
			);

			return h.div.class(PAGE).children(
				h.div.class('flex flex-wrap items-center gap-x-3 gap-y-4').children(
					h.h1
						.ref(Heading)
						.class(`${HEADING} mr-auto flex min-h-9 items-center`)
						.attr('tabindex', '-1')
						.children(title),
					hasPeriod(seen) && [
						h.p
							.key('spans')
							.class(
								'order-last min-h-5 basis-full text-muted-foreground lg:order-none lg:basis-auto'
							)
							.children(
								times.length > 0 &&
									spansOf(
										period,
										Math.max(...times),
										seen.every((metric) => metric.trend || metric.period === undefined)
									)
							),
						h.div
							.key('period')
							.class('w-40')
							.children(
								Select(h, {
									key: 'period',
									props: {
										label: 'Period',
										items: board.periods.map((value) => ({ value, label: wordsFor(value) })),
										value: period,
										size: 'default',
										side: 'bottom'
									},
									onEmit: {
										Picked: ({ value }) => DashboardMessage.PickedPeriod({ period: value })
									}
								})
							)
					],
					shown.length > 1 && tabs()
				),
				h.div.class('flex flex-col gap-3 md:gap-4').children(
					numbers.length > 0 &&
						h.ul
							.class('-mb-3 grid grid-cols-2 gap-x-3 md:mb-0 md:flex md:flex-wrap md:gap-4')
							.children(
								numbers.map((metric) => numberCard(h, cardOf(metric)).key(metric.metricName))
							),
					trends.length + inParts.length + lists.length > 0 &&
						h.div.class('flex flex-wrap gap-3 md:gap-4').children(
							trends.map((metric) =>
								trendCard(h, { ...cardOf(metric), period }).key(metric.metricName)
							),
							lists.map(({ name }) => shortLists.get(name)?.(h, { key: name, props: { person } })),
							inParts.map(({ metric, by }) => {
								const filters = askedBy(metric, period);
								const narrowing = narrowingIn(metric.of, by);
								const { text, relation, variants } = bound.field(metric.of, by);
								const isColored = Object.keys(variants).length > 0;
								return partsCard(h, {
									...cardOf(metric),
									nameOf: ({ value, label }) =>
										value === null || value === ''
											? 'Not set'
											: text({ value: value as never, label: label ?? undefined }),
									hrefOf: ({ value, label }) => {
										const isUnseen = relation && value !== null && label === null;
										if (value === '' || narrowing === 'text' || isUnseen) return undefined;
										const isDay = narrowing !== null && value !== null;
										return listHref(metric, {
											...filters,
											[by]: [isDay ? { from: value, to: value } : value]
										});
									},
									colorOf: ({ value }) =>
										isColored && value !== null
											? BAR_COLORS[variants[String(value)] ?? 'secondary']
											: 'bg-chart',
									unfolded: unfolded.includes(metric.metricName),
									onToggle: DashboardMessage.ToggledParts({ metric: metric.metricName })
								}).key(metric.metricName);
							})
						)
				)
			);
		}
	});
};
