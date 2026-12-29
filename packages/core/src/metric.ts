import * as Schema from 'effect/Schema';
import { mayHide } from './access.ts';
import { sentAs, type AskedFilters, type PartOf, type PeriodIn } from './address.ts';
import { declare, refuse, type Mistake } from './declare.ts';
import { fieldOf } from './field.ts';
import { lengthOf, type Period } from './period.ts';
import type { RecordOf } from './record.ts';
import { filterValueOf, mayRead, narrowingIn, type AnyResource } from './resource.ts';
import type { Query, Right } from './right.ts';
import type { Counted, TallyWithEach } from './source.ts';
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
	readonly sum: string | undefined;
	readonly average: string | undefined;
	readonly trend: boolean;
	readonly goal: number | undefined;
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

export type AnswerOf<Q> = Q extends { readonly '~result': infer Answer } ? Answer : TallyWithEach;

type WithFigures<R extends AnyResource, Asked> = 'figure' extends keyof AnswerOf<
	R['reads']['tally']
>
	? Asked
	: Mistake<`The query tally of ${R['resourceName']} counts and gives no sum, average or trend. Answer it with Admin.TallyWithFigure`>;

type NumbersIn<Values> = {
	[Field in keyof Values & string]: [NonNullable<Values[Field]>] extends [number]
		? [NonNullable<Values[Field]>] extends [never]
			? never
			: Field
		: never;
}[keyof Values & string];

type Measured<R extends AnyResource> = WithFigures<R, NumbersIn<RecordOf<R['schema']>>>;

type Measure<R extends AnyResource> =
	| { readonly sum?: Measured<R>; readonly average?: never }
	| { readonly average: Measured<R>; readonly sum?: never };

type Drawn<R extends AnyResource> =
	| {
			readonly trend?: false;
			readonly period?: Periods<R>;
			readonly by?: PartOf<R>;
			readonly goal?: never;
	  }
	| {
			readonly trend?: false;
			readonly period?: Periods<R>;
			readonly by?: never;
			readonly goal: number;
	  }
	| {
			readonly trend: true & WithFigures<R, unknown>;
			readonly period: Periods<R>;
			readonly by?: never;
			readonly goal?: never;
	  };

const DAY = 86_400_000;

const takes = (resource: AnyResource, field: string, values: readonly unknown[]) =>
	values.every(Schema.is(Schema.toType(filterValueOf(resource, field, 'asked'))));

const DAYS_OF_A_SPAN = [{ from: '2026-01-01', to: '2026-01-02' }];

export const Metric = <const Name extends string, R extends AnyResource>(
	metricName: Name,
	options: {
		readonly of: R & Tallies<R>;
		readonly title?: string;
		readonly help?: string;
		readonly filters?: AskedFilters<R>;
		readonly better?: 'more' | 'less';
	} & Drawn<R> &
		Measure<R>
): MetricClass<Name, R> => {
	const filters: AnyMetric['filters'] = options.filters ?? {};
	const period = options.period as PeriodIn<R> | undefined;
	if (period !== undefined && filters[period] !== undefined)
		refuse(
			`${metricName} has ${period} in filters and as its period, and a person chooses the period. Keep one of the two.`
		);
	if (period !== undefined && (narrowingIn(options.of, period) ?? 'time') !== 'time')
		refuse(
			`${metricName} has the period ${period}, which is a number and no time. Annotate it with admin: { kind: 'dateTime' }.`
		);
	const unfit = Object.entries(filters).find(
		([field, values = []]) => !takes(options.of, field, values)
	);
	if (unfit)
		refuse(
			`${metricName} has filters: { ${unfit[0]}: ${JSON.stringify(unfit[1])} }, and this filter of ${options.of.resourceName} takes other values.`
		);
	const { trend = false, goal } = options;
	if (trend && period !== undefined && !takes(options.of, period, DAYS_OF_A_SPAN))
		refuse(
			`${metricName} has a trend over ${period}, and filterAs gives this filter values of its own. A trend asks for a span of days, so leave ${period} out of filterAs.`
		);
	const [sum, average] = [options.sum, options.average] as ReadonlyArray<string | undefined>;
	const measured = sum ?? average;
	const held = measured === undefined ? undefined : options.of.schema.fields[measured];
	if (measured !== undefined && held && fieldOf(measured, held).kind === 'dateTime')
		refuse(`${metricName} adds up ${measured}, which is a time. Use a field with an amount.`);
	if (goal !== undefined && !(goal > 0 && Number.isFinite(goal)))
		refuse(`${metricName} has the goal ${goal}, and a goal is a number above 0.`);
	return declare({
		kind: 'Metric' as const,
		metricName,
		title: options.title ?? wordsOf(metricName),
		help: options.help,
		of: options.of,
		filters: filters as AskedFilters<R>,
		period,
		better: options.better,
		by: options.by,
		sum,
		average,
		trend,
		goal
	});
};

const twoDigits = (value: number) => String(value).padStart(2, '0');

const dayBefore = (now: number, days: number) => {
	const at = new Date(now);
	at.setDate(at.getDate() - days);
	return [at.getFullYear(), twoDigits(at.getMonth() + 1), twoDigits(at.getDate())].join('-');
};

export const askedBy = (
	{ filters, period, trend }: AnyMetric,
	chosen: Period,
	now = Date.now()
): AnyMetric['filters'] => {
	if (period === undefined) return filters;
	const days = Math.round(lengthOf(chosen) / DAY);
	const span = { from: dayBefore(now, days - 1), to: dayBefore(now, 0) };
	return { ...filters, [period]: [trend ? span : chosen] };
};

export const isFigure = ({ sum, average, trend }: AnyMetric) =>
	trend || sum !== undefined || average !== undefined;

export const countedAs = <M extends AnyMetric>(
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
	const { of, by = null, sum, average } = metric;
	const { timeZone } = new Intl.DateTimeFormat('en').resolvedOptions();
	return {
		search,
		filters: sentAs(of, asked),
		...(lens !== undefined && { lens }),
		by,
		...(sum !== undefined && { sum }),
		...(average !== undefined && { average }),
		...(trend !== undefined && { trend: { by: trend, zone: timeZone } })
	} as unknown as Counted<M['of']>;
};

export const countedBy = <M extends AnyMetric>(metric: M, chosen: Period, now = Date.now()) =>
	countedAs(metric, {
		asked: askedBy(metric, chosen, now),
		trend: metric.trend ? metric.period : undefined
	});

export const countedForEach = <M extends AnyMetric>(
	{ of, filters, period, sum }: M,
	through: string,
	ids: readonly string[]
) =>
	({
		search: '',
		filters: sentAs(of, {
			...filters,
			...(period !== undefined && { [period]: ['last 7 days'] })
		}),
		by: null,
		...(sum !== undefined && { sum }),
		each: { through, by: period, ids }
	}) as unknown as Counted<M['of']>;

export const mayCount = (
	{ of, filters, period, by, sum, average }: AnyMetric,
	person: unknown,
	holds: (right: Right) => boolean
) => {
	const isHidden = mayHide(of, person);
	const read = [...Object.keys(filters), period, by, sum, average].filter(
		(field) => field !== undefined
	);
	return mayRead(of, 'tally', holds) && !read.some(isHidden);
};

export const checkMetrics = (
	place: string,
	metrics: readonly AnyMetric[],
	resources: readonly AnyResource[]
) => {
	for (const { kind, metricName, of } of metrics) {
		if (kind !== 'Metric')
			refuse(
				`A metric ${place} is no metric. A spread copies nothing from a class, so declare it with Admin.Metric.`
			);
		if (!resources.includes(of))
			refuse(`${metricName} counts ${of.resourceName}, which is no resource of the panel`);
	}
};
