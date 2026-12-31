import { mayHide } from './access.ts';
import { sentAs, type AskedFilters, type PartOf, type PeriodIn } from './address.ts';
import { CHECKED } from './checked.ts';
import { declare, refuse, type Mistake } from './declare.ts';
import { fieldOf } from './field.ts';
import type { Viewer } from './lens.ts';
import { checkLinks, linksOf, type Link, type Target } from './link.ts';
import { closedTo } from './own-filter.ts';
import { isNamed, type Period } from './period.ts';
import type { RecordOf } from './record.ts';
import { filterableIn, mayRead, narrowingIn, takes, type AnyResource } from './resource.ts';
import type { Query } from './right.ts';
import type { Counted, TallyWithEach } from './source.ts';
import { wordsOf } from './words.ts';

export interface AnyMetric {
	readonly kind: 'Metric';
	readonly metricName: string;
	readonly title: string;
	readonly help: string | undefined;
	readonly helpLink: Target | undefined;
	readonly of: AnyResource;
	readonly filters: { readonly [field in string]?: readonly unknown[] };
	readonly period: string | undefined;
	readonly better: 'more' | 'less' | undefined;
	readonly by: string | undefined;
	readonly sum: string | undefined;
	readonly average: string | undefined;
	readonly last: string | undefined;
	readonly trend: boolean;
	readonly readings: string | undefined;
	readonly goal: number | undefined;
}

type Held<Has extends Option, Key extends Option, Value> = [Option] extends [Has]
	? Value | undefined
	: Key extends Has
		? Value
		: undefined;

export interface MetricClass<
	Name extends string,
	R extends AnyResource,
	Has extends Option = Option
> extends AnyMetric {
	new (_: never): object;
	readonly metricName: Name;
	readonly of: R;
	readonly filters: AskedFilters<R>;
	readonly period: Held<Has, 'period', string>;
	readonly by: Held<Has, 'by', PartOf<R>>;
	readonly sum: Held<Has, 'sum', string>;
	readonly average: Held<Has, 'average', string>;
	readonly last: Held<Has, 'last', string>;
}

type Option = Exclude<keyof AnyMetric, 'kind' | 'metricName' | 'readings'>;

type EachKnown<Given> = {
	readonly [Key in keyof Given]: Key extends Option
		? unknown
		: Mistake<`A metric has no option ${Key & string}`>;
};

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
	| { readonly sum?: Measured<R>; readonly average?: never; readonly last?: never }
	| { readonly average: Measured<R>; readonly sum?: never; readonly last?: never }
	| {
			readonly last: Measured<R>;
			readonly sum?: never;
			readonly average?: never;
			readonly by?: never;
	  };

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
	  }
	| {
			readonly trend: Periods<R>;
			readonly last: Measured<R>;
			readonly period?: never;
			readonly by?: never;
			readonly goal?: never;
	  };

const DAYS_OF_A_SPAN = [{ from: '2026-01-01', to: '2026-01-02' }];

const checkMetric = (
	metric: AnyMetric,
	helpLink: Pick<Link<never>, 'title' | 'href'> | undefined
) => {
	const { metricName, of, filters, period, help, last, trend, readings, goal } = metric;
	if (period !== undefined && filters[period] !== undefined)
		refuse(
			`${metricName} has ${period} in filters and as its period, and a person chooses the period. Keep one of the two.`
		);
	if (period !== undefined && (narrowingIn(of, period) ?? 'time') !== 'time')
		refuse(
			`${metricName} has the period ${period}, which is a number and no time. Annotate it with admin: { kind: 'dateTime' }.`
		);
	const unfit = Object.entries(filters).find(([field, values = []]) => !takes(of, field, values));
	if (unfit)
		refuse(
			`${metricName} has filters: { ${unfit[0]}: ${JSON.stringify(unfit[1])} }, and this filter of ${of.resourceName} takes other values.`
		);
	if (helpLink && help === undefined)
		refuse(`${metricName} has a helpLink and no help. Say in help what the number counts.`);
	checkLinks(metricName, { links: helpLink ? [helpLink] : [] });
	if (last !== undefined && period === undefined && readings === undefined)
		refuse(
			`${metricName} has the last ${last}, and no time says which one is the last. Give it a period, or name the time in trend to draw each reading.`
		);
	if (readings !== undefined && !filterableIn(of).includes(readings))
		refuse(
			`${metricName} draws each reading by ${readings}, which is no filter of ${of.resourceName}. Add it to its filters.`
		);
	if (trend && period !== undefined && !takes(of, period, DAYS_OF_A_SPAN))
		refuse(
			`${metricName} has a trend over ${period}, and filterAs gives this filter values of its own. A trend asks for a span of days, so leave ${period} out of filterAs.`
		);
	const measured = measuredBy(metric);
	const held = measured === undefined ? undefined : of.schema.fields[measured];
	if (measured !== undefined && held && fieldOf(measured, held).kind === 'dateTime')
		refuse(`${metricName} measures ${measured}, which is a time. Use a field with an amount.`);
	if (goal !== undefined && !(goal > 0 && Number.isFinite(goal)))
		refuse(`${metricName} has the goal ${goal}, and a goal is a number above 0.`);
};

export const Metric = <
	const Name extends string,
	R extends AnyResource,
	Given = { readonly [Key in Option]?: unknown }
>(
	metricName: Name,
	options: {
		readonly of: R & Tallies<R>;
		readonly title?: string;
		readonly help?: string;
		readonly helpLink?: Pick<Link<never>, 'title'> & { readonly href: string };
		readonly filters?: AskedFilters<R>;
		readonly better?: 'more' | 'less';
	} & Drawn<R> &
		Measure<R> &
		EachKnown<Given>
): MetricClass<Name, R, keyof Given & Option> => {
	const filters: AnyMetric['filters'] = options.filters ?? {};
	const period = options.period as PeriodIn<R> | undefined;
	const { help, helpLink } = options;
	const links = helpLink ? [helpLink] : [];
	const { goal, last } = options as { readonly goal?: number; readonly last?: string };
	const readings = typeof options.trend === 'string' ? options.trend : undefined;
	const trend = readings !== undefined || options.trend === true;
	const [sum, average] = [options.sum, options.average] as ReadonlyArray<string | undefined>;
	const metric: Omit<AnyMetric, 'of' | 'filters'> &
		Pick<MetricClass<Name, R, never>, 'of' | 'filters' | 'metricName'> = {
		kind: 'Metric' as const,
		metricName,
		title: options.title ?? wordsOf(metricName),
		help,
		helpLink: linksOf({ links })[0],
		of: options.of,
		filters: filters as AskedFilters<R>,
		period,
		better: options.better,
		by: options.by,
		sum,
		average,
		last,
		trend,
		readings,
		goal
	};
	if (CHECKED) checkMetric(metric, helpLink);
	return declare(metric) as never;
};

export const measuredBy = ({ sum, average, last }: AnyMetric) => sum ?? average ?? last;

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
		each: { through, ...(period !== undefined && { by: period }), ids }
	}) as unknown as Counted<M['of']>;

export const mayCount = (
	{ of, filters, period, by, sum, average, last, readings }: AnyMetric,
	viewer: Viewer
) => {
	const read = [period, by, sum, average, last, readings].filter((field) => field !== undefined);
	return (
		mayRead(of, 'tally', viewer.holds) &&
		!read.some(mayHide(of, viewer.person)) &&
		!Object.keys(filters).some(closedTo(of, viewer))
	);
};

export const takesHere = ({ filters, period }: AnyMetric, resource: AnyResource) => {
	const filterable: readonly unknown[] = filterableIn(resource);
	return [...Object.keys(filters), ...(period === undefined ? [] : [period])].every((field) =>
		filterable.includes(field)
	);
};

export const checkPeriods = (
	place: string,
	{ metricName, of, period }: AnyMetric,
	periods: readonly Period[]
) => {
	const unknown =
		period !== undefined && periods.find((word) => isNamed(word) && !takes(of, period, [word]));
	if (unknown)
		refuse(
			`${metricName} counts ${place} during "${unknown}", and filterAs gives its period ${period} values of its own. Leave ${period} out of filterAs, or choose another period.`
		);
};

export const checkReadings = (place: string, { metricName, readings }: AnyMetric) => {
	if (readings !== undefined)
		refuse(
			`${metricName} draws each reading by ${readings}, and only a card on a record shows that. Give it a period ${place}, or put it into cards with onRecordsOf.`
		);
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
