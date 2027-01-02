import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';

class RunnerHost extends Context.Service<RunnerHost, unknown>()('Cluster.RunnerHost') {}

class PlanOfAlchemy extends Context.Service<PlanOfAlchemy, unknown>()('alchemy/Context') {}

export const isOnServer = Effect.map(
	Effect.all([Effect.serviceOption(RunnerHost), Effect.serviceOption(PlanOfAlchemy)]),
	(others) => others.every(Option.isNone)
);
