import { sentAs } from './address.ts';
import { isSpan, type Span } from './filter.ts';
import { measuredBy, type AnyMetric } from './metric.ts';
import {
	isPeriod,
	isRecent,
	isWithToday,
	ownTimeZone,
	withToday,
	type Period,
	type WithToday
} from './period.ts';
import { narrowingIn, type AnyResource } from './resource.ts';
import type { Counted } from './source.ts';

const DAY = 86_400_000;

export const askedBy = (
	{ filters, period, trend }: AnyMetric,
	chosen: Period
): AnyMetric['filters'] =>
	period === undefined
		? filters
		: { ...filters, [period]: [trend && isRecent(chosen) ? withToday(chosen) : chosen] };

export const isFigure = (metric: AnyMetric) => metric.trend || measuredBy(metric) !== undefined;

const countedAs = <M extends AnyMetric>(
	metric: M,
	{
		asked,
		search = '',
		lens,
		trend
	}: {
		readonly asked: AnyMetric['filters'];
		readonly search?: string;
		readonly lens?: string | undefined;
		readonly trend: string | undefined;
	}
): Counted<M['of']> => {
	const { of, by = null, sum, average, last, period, readings } = metric;
	return {
		search,
		filters: sentAs(of, asked),
		...(lens !== undefined && { lens }),
		by,
		...(sum !== undefined && { sum }),
		...(average !== undefined && { average }),
		...(last !== undefined && { last: { of: last, by: readings ?? period } }),
		...(trend !== undefined && { trend: { by: trend, zone: ownTimeZone() } })
	} as unknown as Counted<M['of']>;
};

export const countedBy = <M extends AnyMetric>(metric: M, chosen: Period) =>
	countedAs(metric, {
		asked: askedBy(metric, chosen),
		trend: metric.trend ? (metric.readings ?? metric.period) : undefined
	});

type Asked = AnyMetric['filters'];

export interface CountedHere {
	readonly metric: AnyMetric;
	readonly counted: Counted<AnyResource>;
	readonly asked: Asked;
	readonly missing: Asked;
	readonly during: Period | WithToday | Span<string> | undefined;
}

const MOST = 100 * 365 * DAY;

const sameIn = (values: readonly unknown[] = []) =>
	values.map((each) => JSON.stringify(each)).sort();
const isSame = (values: readonly unknown[] | undefined, others: readonly unknown[] | undefined) =>
	JSON.stringify(sameIn(values)) === JSON.stringify(sameIn(others));

const spanIn = ([value, ...others]: readonly unknown[] = []) => {
	if (others.length > 0) return undefined;
	if (isPeriod(value) || isWithToday(value)) return value;
	if (!isSpan(value)) return undefined;
	const { from, to }: Span<string> = value;
	return from !== undefined && to !== undefined && Date.parse(to) - Date.parse(from) < MOST
		? { from, to }
		: undefined;
};

const takesTrend = ({ reads }: AnyResource) =>
	Object.hasOwn(
		(reads.tally as { readonly definition?: { readonly input?: object } } | undefined)?.definition
			?.input ?? {},
		'trend'
	);

export const countedHere = (
	metric: AnyMetric,
	{
		asked,
		search,
		lens,
		startsWith = 'last 30 days'
	}: {
		readonly asked: Asked;
		readonly search?: string;
		readonly lens?: string | undefined;
		readonly startsWith?: Period | undefined;
	}
): CountedHere => {
	const { of, period, filters, readings } = metric;
	const isOwn = period !== undefined && asked[period] === undefined;
	const own = isOwn ? askedBy(metric, startsWith) : filters;
	const missing = Object.fromEntries(
		Object.entries(own).filter(([field, values]) => !isSame(asked[field], values))
	);
	const counts = Object.fromEntries(
		Object.entries({ ...asked, ...missing }).sort(([one], [other]) => (one < other ? -1 : 1))
	);
	const span = period === undefined ? undefined : spanIn(counts[period]);
	const trend = metric.trend && (readings ?? span) !== undefined;
	const compares =
		typeof span === 'object' &&
		period !== undefined &&
		narrowingIn(of, period) === 'time' &&
		takesTrend(of);
	return {
		metric: Object.assign(Object.create(metric), { trend }),
		counted: countedAs(metric, {
			asked: counts,
			...(search !== undefined && { search }),
			lens,
			trend: readings ?? (trend || compares ? period : undefined)
		}),
		asked: counts,
		missing,
		during: isOwn ? startsWith : span
	};
};
