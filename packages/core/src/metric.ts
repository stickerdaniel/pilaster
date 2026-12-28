import * as Schema from 'effect/Schema';
import { mayHide } from './access.ts';
import { sentAs, type AskedFilters, type PartOf, type PeriodIn } from './address.ts';
import { declare, refuse, type Mistake } from './declare.ts';
import type { Period } from './period.ts';
import { filterValueOf, mayRead, narrowingIn, type AnyResource } from './resource.ts';
import type { Query, Right } from './right.ts';
import type { Counted } from './source.ts';
import { wordsOf } from './words.ts';

export interface AnyMetric {
	readonly kind: 'Metric';
	readonly metricName: string;
	readonly title: string;
	readonly help: string | undefined;
	readonly of: AnyResource;
	readonly filters: { readonly [field in string]?: readonly unknown[] };
	readonly period: string | undefined;
	readonly better: 'more' | 'less' | undefined;
	readonly by: string | undefined;
}

export interface MetricClass<Name extends string, R extends AnyResource> extends AnyMetric {
	new (_: never): object;
	readonly metricName: Name;
	readonly of: R;
	readonly filters: AskedFilters<R>;
	readonly by: PartOf<R> | undefined;
}

type Tallies<R extends AnyResource> = R['reads']['tally'] extends Query
	? unknown
	: Mistake<`A metric counts with the query tally, so the reads of ${R['resourceName']} need it`>;

type Periods<R extends AnyResource> = [PeriodIn<R>] extends [never]
	? Mistake<`${R['resourceName']} has no filter by a time. Add a time to its filters, or give one in filterAs the values of Admin.When`>
	: PeriodIn<R>;

export const Metric = <const Name extends string, R extends AnyResource>(
	metricName: Name,
	options: {
		readonly of: R & Tallies<R>;
		readonly title?: string;
		readonly help?: string;
		readonly filters?: AskedFilters<R>;
		readonly period?: Periods<R>;
		readonly better?: 'more' | 'less';
		readonly by?: PartOf<R>;
	}
): MetricClass<Name, R> => {
	const filters: AnyMetric['filters'] = options.filters ?? {};
	const period = options.period as PeriodIn<R> | undefined;
	if (period !== undefined && filters[period] !== undefined)
		refuse(
			`${metricName} has ${period} in filters and as its period, and a person chooses the period. Keep one of the two.`
		);
	if (period !== undefined && (narrowingIn(options.of, period) ?? 'time') !== 'time')
		refuse(
			`${metricName} has the period ${period}, and this field is a number and no time. Annotate it with admin: { kind: 'dateTime' }, or give ${metricName} another period.`
		);
	const unfit = Object.entries(filters).find(([field, values = []]) => {
		const value = Schema.toType(filterValueOf(options.of, field, 'asked'));
		return !values.every(Schema.is(value));
	});
	if (unfit)
		refuse(
			`${metricName} has filters: { ${unfit[0]}: ${JSON.stringify(unfit[1])} }, and the filter ${unfit[0]} of ${options.of.resourceName} takes other values.`
		);
	return declare({
		kind: 'Metric' as const,
		metricName,
		title: options.title ?? wordsOf(metricName),
		help: options.help,
		of: options.of,
		filters: filters as AskedFilters<R>,
		period,
		better: options.better,
		by: options.by
	});
};

export const askedBy = ({ filters, period }: AnyMetric, chosen: Period): AnyMetric['filters'] =>
	period === undefined ? filters : { ...filters, [period]: [chosen] };

export const countedBy = <M extends AnyMetric>(metric: M, chosen: Period): Counted<M['of']> =>
	({
		search: '',
		filters: sentAs(metric.of, askedBy(metric, chosen)),
		by: metric.by ?? null
	}) as unknown as Counted<M['of']>;

export const mayCount = (
	{ of, filters, period, by }: AnyMetric,
	person: unknown,
	holds: (right: Right) => boolean
) => {
	const isHidden = mayHide(of, person);
	const read = [...Object.keys(filters), period, by].filter((field) => field !== undefined);
	return mayRead(of, 'tally', holds) && !read.some(isHidden);
};
