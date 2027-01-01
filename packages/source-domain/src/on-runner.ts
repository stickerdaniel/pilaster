import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';

class RunnerHost extends Context.Service<RunnerHost, unknown>()('Cluster.RunnerHost') {}

export const isOnRunner = Effect.map(Effect.serviceOption(RunnerHost), Option.isSome);
