import * as DomainCluster from '@alchemy.run/domain/EffectCluster';
import * as Cluster from '@alchemy.run/effect-cluster';
import * as ClusterDocker from '@alchemy.run/effect-cluster/Docker';
import { PgClient } from '@effect/sql-pg';
import * as Config from 'effect/Config';
import * as Layer from 'effect/Layer';
import { layerPostgres } from '#repo/source-domain/postgres';
import { layerSecrets } from '#repo/source-domain/secrets';
import { Demo, hostDemo } from '../demo.ts';
import { DEMO_ROOT_KEY } from '../vault.ts';

const CONNECTIONS = 5;

export const Database = ClusterDocker.Database('Records');

const client = PgClient.layerConfig({
	url: Config.Redacted('CLUSTER_DATABASE_URL'),
	maxConnections: Config.succeed(CONNECTIONS)
});

const VaultLive = layerSecrets({ root: { name: 'demo', key: DEMO_ROOT_KEY }, client });

const Runners = ClusterDocker.SwarmPool('Runners', {
	replicas: 2,
	databaseConnections: CONNECTIONS
}).pipe(Layer.provide(Database), Layer.merge(VaultLive));

export default hostDemo(
	DomainCluster.layerEntities().pipe(
		Layer.provide(Cluster.layerObjectHost('Demo', { main: import.meta.url, pool: Runners }))
	),
	Layer.merge(layerPostgres(client, { model: Demo }), VaultLive)
);
