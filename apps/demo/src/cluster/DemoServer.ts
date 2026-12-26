import { join } from 'node:path';
import * as Docker from '@alchemy.run/docker';
import * as Cluster from '@alchemy.run/effect-cluster';
import * as Clock from 'effect/Clock';
import * as Config from 'effect/Config';
import * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as HttpPlatform from 'effect/http/HttpPlatform';
import { HttpServerRequest } from 'effect/http/HttpServerRequest';
import * as HttpStaticServer from 'effect/http/HttpStaticServer';
import * as Layer from 'effect/Layer';
import * as Scope from 'effect/Scope';
import { DemoApi, seed } from '../demo.ts';
import { generateFixtures, threeBookings } from '../fixtures.ts';
import DemoHost, { Database } from './host.ts';

const PAGES = '/app/pages';
const HOUR = 3_600_000;

const seedFew = Effect.gen(function* () {
	const now = yield* Clock.currentTimeMillis;
	const { set } = yield* generateFixtures(Math.floor(now / HOUR) * HOUR, 1000);
	yield* seed({ ...threeBookings(set), repairs: set.repairs.slice(0, 3) });
});

const untilExit =
	<Provided, LayerError, Needed>(layer: Layer.Layer<Provided, LayerError, Needed>) =>
	<A, E, R>(effect: Effect.Effect<A, E, R>) =>
		Effect.flatMap(Scope.make(), (scope) =>
			Effect.flatMap(Layer.buildWithScope(layer, scope), (context) =>
				Effect.provideContext(effect, context)
			)
		);

export default class DemoServer extends Docker.Service<DemoServer>()(
	'Server',
	Effect.gen(function* () {
		const { url, network } = yield* Cluster.Database.Database;
		const port = yield* Config.Port('DEMO_PORT');
		return {
			main: import.meta.url,
			port: 3000,
			ports: [{ external: port, internal: 3000, mode: 'host' as const }],
			environment: { CLUSTER_DATABASE_URL: url, DEMO_PORT: String(port) },
			networks: network?.kind === 'docker' ? [{ name: network.name }] : [],
			volumes: [
				{
					hostPath: join(import.meta.dirname, '../../dist'),
					containerPath: PAGES,
					readOnly: true
				}
			]
		};
	}).pipe(Effect.provide(Database)),
	Effect.gen(function* () {
		const { fetch } = yield* DemoApi;
		const pages = yield* Effect.orDie(HttpStaticServer.make({ root: PAGES, spa: true }));
		const context = yield* Effect.context<Effect.Services<typeof seedFew>>();
		const seeded = yield* Effect.cachedWithTTL(Effect.provideContext(seedFew, context), (exit) =>
			Exit.isSuccess(exit) ? Duration.infinity : 0
		);
		return {
			fetch: Effect.gen(function* () {
				const { url } = yield* HttpServerRequest;
				yield* Effect.orDie(seeded);
				return yield* url.startsWith('/api') ? fetch : pages;
			})
		};
	}).pipe(untilExit(Layer.merge(DemoHost, HttpPlatform.layer)))
) {}
