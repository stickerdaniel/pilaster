import { declare, refuse, repeatedIn } from './declare.ts';
import type { AnyLens } from './lens.ts';
import { checkMetrics, checkPeriods, checkReadings, type AnyMetric } from './metric.ts';
import { Recent, type Period } from './period.ts';
import type { AnyResource } from './resource.ts';
import { wordsOf } from './words.ts';

export interface AnyDashboard {
	readonly kind: 'Dashboard';
	readonly dashboardName: string;
	readonly title: string;
	readonly metrics: readonly AnyMetric[];
	readonly lists: readonly AnyLens[];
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
		readonly lists?: readonly AnyLens[];
		readonly periods?: readonly [P, ...P[]];
		readonly startsWith?: NoInfer<P>;
	}
): DashboardClass<Name, M> => {
	const periods: readonly Period[] = options.periods ?? Recent.literals;
	return declare({
		kind: 'Dashboard' as const,
		dashboardName,
		title: options.title ?? wordsOf(dashboardName),
		metrics: options.metrics,
		lists: options.lists ?? [],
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
	for (const { kind, dashboardName, metrics, periods, lists } of dashboards) {
		if (kind !== 'Dashboard')
			refuse(
				`A dashboard of ${panelName} is no dashboard. A spread copies nothing from a class, so declare it with Admin.Dashboard.`
			);
		checkMetrics(`of ${dashboardName}`, metrics, resources);
		for (const metric of metrics) {
			checkReadings(`on ${dashboardName}`, metric);
			checkPeriods(`on ${dashboardName}`, metric, periods);
		}
		const twice = repeatedIn(metrics.map(({ metricName }) => metricName));
		if (twice) refuse(`${dashboardName} shows ${twice} twice`);
		const stray = lists.find((lens) => !resources.some(({ lenses }) => lenses.includes(lens)));
		if (stray)
			refuse(
				`${dashboardName} lists ${stray.lensId}, which no resource of ${panelName} has in its lenses`
			);
		const listed = repeatedIn(lists.map(({ lensId }) => lensId));
		if (listed) refuse(`${dashboardName} lists ${listed} twice`);
	}
	const twice = repeatedIn(dashboards.map(({ dashboardName }) => dashboardName));
	if (twice) refuse(`Two dashboards are named ${twice}`);
};
