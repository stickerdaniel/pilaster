import { layerEntities } from '@alchemy.run/domain/EffectCluster';
import { RunnerHost } from '@alchemy.run/effect-cluster/Host';
import { type ClusterObjects, layerObjectHost } from '@alchemy.run/effect-cluster/ObjectHost';
import { PgClient } from '@effect/sql-pg';
import { stackConstant } from 'alchemy/Runtime/Bootstrap';
import { RuntimeContext } from 'alchemy/RuntimeContext';
import type { ObjectHost } from 'alchemy/Workers/ObjectHost';
import * as ClusterWorkflowEngine from 'effect/cluster/ClusterWorkflowEngine';
import * as SingleRunner from 'effect/cluster/SingleRunner';
import * as ConfigProvider from 'effect/ConfigProvider';
import * as Digest from 'effect/crypto/Digest';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Redacted from 'effect/Redacted';
import { newRuntime } from './one-process.ts';

globalThis.__ALCHEMY_RUNTIME__ = true;

export const makeRunner = (url: Redacted.Redacted<string>) => {
	const config = ConfigProvider.layer(
		ConfigProvider.fromUnknown({ CLUSTER_DATABASE_URL: Redacted.value(url) })
	);
	const hosted: Array<Layer.Layer<never, never, never>> = [];
	const objects = layerObjectHost('Market', {
		main: import.meta.url,
		pool: Layer.empty as never
	}) as Layer.Layer<ObjectHost | ClusterObjects>;
	const host = layerEntities().pipe(
		Layer.provide(objects),
		Layer.provide(
			Layer.succeed(RunnerHost, {
				host: ({ entity, instance, context, options }, beside) =>
					Effect.sync(() => {
						const own = Layer.succeedContext(context);
						const held = entity.toLayer(Effect.provide(instance, context) as never, options);
						hosted.push(held.pipe(Layer.provide(own)) as never, beside as never);
					})
			})
		),
		Layer.provide(Layer.sync(RuntimeContext, newRuntime)),
		Layer.provide(stackConstant('market', 'test')),
		Layer.provide(config)
	);
	const join = Effect.suspend(() =>
		Layer.build(
			Layer.mergeAll(Layer.empty, ...hosted).pipe(
				Layer.provide(ClusterWorkflowEngine.layer),
				Layer.provideMerge(
					SingleRunner.layer({
						runnerStorage: 'memory',
						shardingConfig: { entityTerminationTimeout: '1 second' }
					})
				),
				Layer.provide(PgClient.layer({ url })),
				Layer.provide([Digest.layerWebCrypto, config])
			)
		)
	);
	return { host, join };
};
