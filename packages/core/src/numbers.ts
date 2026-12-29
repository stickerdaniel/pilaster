import { isSpan, type Span } from './filter.ts';
import { askedBy, countedAs, type AnyMetric } from './metric.ts';
import { isPeriod, type Period } from './period.ts';
import { filterableIn, narrowingIn, type AnyResource } from './resource.ts';
import type { Counted } from './source.ts';

type Asked = AnyMetric['filters'];

export interface CountedHere {
	readonly metric: AnyMetric;
	readonly counted: Counted<AnyResource>;
	readonly asked: Asked;
	readonly missing: Asked;
	readonly during: Period | Span<string> | undefined;
}

const MOST = 100 * 365 * 86_400_000;

const sameIn = (values: readonly unknown[] = []) =>
	values.map((each) => JSON.stringify(each)).sort();
const isSame = (values: readonly unknown[] | undefined, others: readonly unknown[] | undefined) =>
	JSON.stringify(sameIn(values)) === JSON.stringify(sameIn(others));

const spanIn = ([value, ...others]: readonly unknown[] = []) => {
	if (others.length > 0) return undefined;
	if (isPeriod(value)) return value;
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

export const takesHere = ({ filters, period }: AnyMetric, resource: AnyResource) => {
	const filterable = filterableIn(resource);
	return [...Object.keys(filters), ...(period === undefined ? [] : [period])].every((field) =>
		filterable.includes(field)
	);
};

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
	},
	now = Date.now()
): CountedHere => {
	const { of, period, filters } = metric;
	const isOwn = period !== undefined && asked[period] === undefined;
	const own = isOwn ? askedBy(metric, startsWith, now) : filters;
	const missing = Object.fromEntries(
		Object.entries(own).filter(([field, values]) => !isSame(asked[field], values))
	);
	const counts = Object.fromEntries(
		Object.entries({ ...asked, ...missing }).sort(([one], [other]) => (one < other ? -1 : 1))
	);
	const span = period === undefined ? undefined : spanIn(counts[period]);
	const trend = metric.trend && span !== undefined;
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
			trend: trend || compares ? period : undefined
		}),
		asked: counts,
		missing,
		during: isOwn ? startsWith : span
	};
};
