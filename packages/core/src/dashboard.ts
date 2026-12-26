import { declare, refuse, repeatedIn } from './declare.ts';
import type { AnyMetric } from './metric.ts';
import { Period } from './period.ts';
import type { AnyResource } from './resource.ts';
import { wordsOf } from './words.ts';

export interface AnyDashboard {
	readonly kind: 'Dashboard';
	readonly dashboardName: string;
	readonly title: string;
	readonly metrics: readonly AnyMetric[];
	readonly periods: readonly Period[];
	readonly startsWith: Period;
}

export interface DashboardClass<
	Name extends string,
	M extends readonly AnyMetric[]
> extends AnyDashboard {
	new (_: never): object;
	readonly dashboardName: Name;
	readonly metrics: M;
}

export const Dashboard = <
	const Name extends string,
	const M extends readonly AnyMetric[],
	const P extends Period = Period
>(
	dashboardName: Name,
	options: {
		readonly title?: string;
		readonly metrics: M;
		readonly periods?: readonly [P, ...P[]];
		readonly startsWith?: NoInfer<P>;
	}
): DashboardClass<Name, M> => {
	const periods: readonly Period[] = options.periods ?? Period.literals;
	return declare({
		kind: 'Dashboard' as const,
		dashboardName,
		title: options.title ?? wordsOf(dashboardName),
		metrics: options.metrics,
		periods,
		startsWith: options.startsWith ?? periods[0] ?? 'last 30 days'
	});
};

export const checkDashboards = ({
	panelName,
	dashboards,
	resources
}: {
	readonly panelName: string;
	readonly dashboards: readonly AnyDashboard[];
	readonly resources: readonly AnyResource[];
}) => {
	for (const { kind, dashboardName, metrics } of dashboards) {
		if (kind !== 'Dashboard')
			refuse(
				`A dashboard of ${panelName} is no dashboard. A spread copies nothing from a class, so declare it with Admin.Dashboard.`
			);
		for (const { kind, metricName, of } of metrics) {
			if (kind !== 'Metric')
				refuse(
					`A metric of ${dashboardName} is no metric. A spread copies nothing from a class, so declare it with Admin.Metric.`
				);
			if (!resources.includes(of))
				refuse(`${metricName} counts ${of.resourceName}, which is no resource of the panel`);
		}
		const twice = repeatedIn(metrics.map(({ metricName }) => metricName));
		if (twice) refuse(`${dashboardName} shows ${twice} twice`);
	}
	const twice = repeatedIn(dashboards.map(({ dashboardName }) => dashboardName));
	if (twice) refuse(`Two dashboards are named ${twice}`);
};
