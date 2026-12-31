import * as Docker from '@alchemy.run/docker';
import * as Cluster from '@alchemy.run/effect-cluster';
import * as Effect from 'effect/Effect';
import * as HttpRouter from 'effect/http/HttpRouter';
import * as Layer from 'effect/Layer';
import * as Scope from 'effect/Scope';
import { ClubApi } from './club.ts';
import ClubLive, { Database } from './host.ts';
import { startMove } from './start.ts';

const Api = Layer.unwrap(Effect.map(ClubApi, ({ fetch }) => HttpRouter.add('*', '/api/*', fetch)));

const setup = Effect.gen(function* () {
	const scope = yield* Scope.make();
	const club = yield* Layer.build(ClubLive).pipe(Scope.provide(scope));
	yield* Effect.provide(startMove, club);
	const web = Api.pipe(Layer.provide(Layer.succeedContext(club)));
	const fetch = yield* HttpRouter.toHttpEffect(web).pipe(Scope.provide(scope));
	return { fetch };
});

export default class ClubServer extends Docker.Service<ClubServer>()(
	'Server',
	Effect.gen(function* () {
		const { url, network } = yield* Cluster.Database.Database;
		return {
			main: import.meta.url,
			port: 3000,
			ports: [{ external: 3000, internal: 3000, mode: 'host' as const }],
			environment: { CLUSTER_DATABASE_URL: url },
			networks: network?.kind === 'docker' ? [{ name: network.name }] : []
		};
	}).pipe(Effect.provide(Database)),
	setup
) {}
