import type { Filtered, PartOf } from './address.ts';
import { declare, type Mistake } from './declare.ts';
import type { Period } from './period.ts';
import type { AnyResource } from './resource.ts';
import type { Query } from './right.ts';
import type { Counted } from './source.ts';
import { wordsOf } from './words.ts';

export interface AnyMetric {
	readonly kind: 'Metric';
	readonly metricName: string;
	readonly title: string;
	readonly of: AnyResource;
	readonly filters: { readonly [field in string]?: unknown };
	readonly period: string | undefined;
	readonly better: 'more' | 'less' | undefined;
	readonly by: string | undefined;
}

interface MetricClass<Name extends string, R extends AnyResource> extends AnyMetric {
	new (_: never): object;
	readonly metricName: Name;
	readonly of: R;
	readonly filters: Filtered<R>['filters'];
	readonly by: PartOf<R> | undefined;
}

type Tallies<R extends AnyResource> = R['reads']['tally'] extends Query
	? unknown
	: Mistake<`A metric counts with the query tally, so the reads of ${R['resourceName']} need it`>;

type PeriodIn<R extends AnyResource> = {
	[Field in keyof R['filterAs'] & string]: R['filterAs'][Field] extends {
		readonly Type: infer Value;
	}
		? Period extends Value
			? Field
			: never
		: never;
}[keyof R['filterAs'] & string];

export const Metric = <const Name extends string, R extends AnyResource>(
	metricName: Name,
	options: {
		readonly of: R & Tallies<R>;
		readonly title?: string;
		readonly filters?: Filtered<R>['filters'];
		readonly period?: PeriodIn<R>;
		readonly better?: 'more' | 'less';
		readonly by?: PartOf<R>;
	}
): MetricClass<Name, R> =>
	declare({
		kind: 'Metric' as const,
		metricName,
		title: options.title ?? wordsOf(metricName),
		of: options.of,
		filters: options.filters ?? {},
		period: options.period,
		better: options.better,
		by: options.by
	});

export const countedBy = <M extends AnyMetric>(
	{ filters, period, by }: M,
	chosen: Period
): Counted<M['of']> =>
	({
		search: '',
		filters: period === undefined ? filters : { ...filters, [period]: chosen },
		by: by ?? null
	}) as unknown as Counted<M['of']>;
