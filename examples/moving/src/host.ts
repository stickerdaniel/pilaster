import * as DomainCluster from '@alchemy.run/domain/EffectCluster';
import * as Cluster from '@alchemy.run/effect-cluster';
import * as ClusterDocker from '@alchemy.run/effect-cluster/Docker';
import * as Layer from 'effect/Layer';
import { Club, resources } from './club.ts';
import { FileSettings, FilesLive } from './files.ts';
import { SignedInLive } from './sign-in.ts';
import { StoreLive } from './store.ts';

export const Database = ClusterDocker.Database('Records');
const Runners = ClusterDocker.SwarmPool('Runners', { replicas: 2 }).pipe(
	Layer.provide(Database),
	Layer.merge(FileSettings)
);

const EventsLive = DomainCluster.layerEntities().pipe(
	Layer.provide(Cluster.layerObjectHost('Club', { main: import.meta.url, pool: Runners }))
);

export default resources.guards.pipe(
	Layer.provideMerge(Club.layer(resources.layer)),
	Layer.provide([EventsLive, StoreLive]),
	Layer.provideMerge(FilesLive),
	Layer.provideMerge(SignedInLive)
);
