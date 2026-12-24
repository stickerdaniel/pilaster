import { declare } from './declare.ts';
import type { Carries, Query, Right } from './right.ts';

export interface AnyMetric {
	readonly kind: 'Metric';
	readonly metricName: string;
	readonly title: string;
	readonly read: Query;
	readonly right: Right;
}

interface MetricClass<Name extends string, Q extends Query, R extends Right> extends AnyMetric {
	new (_: never): object;
	readonly metricName: Name;
	readonly read: Q;
	readonly right: R;
}

export const Metric = <const Name extends string, Q extends Query, R extends Right = never>(
	metricName: Name,
	{
		title,
		read,
		right
	}: { readonly title: string; readonly read: Q; readonly right: R & Carries<Q, R> }
): MetricClass<Name, Q, R> => declare({ kind: 'Metric' as const, metricName, title, read, right });
