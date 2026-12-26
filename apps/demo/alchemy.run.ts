import * as Docker from '@alchemy.run/docker';
import * as Cluster from '@alchemy.run/effect-cluster';
import * as Alchemy from 'alchemy';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import DemoServer from './src/cluster/DemoServer.ts';

export default Alchemy.Stack(
	'Demo',
	{
		providers: Layer.mergeAll(Docker.providers(), Cluster.providers()),
		state: Alchemy.localState()
	},
	Effect.map(DemoServer, ({ name }) => ({ service: name }))
);
