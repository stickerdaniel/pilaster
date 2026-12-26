import * as Docker from '@alchemy.run/docker';
import * as Cluster from '@alchemy.run/effect-cluster';
import * as Config from 'effect/Config';
import * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as HttpPlatform from 'effect/http/HttpPlatform';
import { HttpServerRequest } from 'effect/http/HttpServerRequest';
import * as HttpServerResponse from 'effect/http/HttpServerResponse';
import * as HttpStaticServer from 'effect/http/HttpStaticServer';
import * as Layer from 'effect/Layer';
import * as Scope from 'effect/Scope';
import { DemoApi, load } from '../demo.ts';
import { generateSet, SET_NAMES } from '../fixtures.ts';
import DemoHost, { Database } from './host.ts';

const PAGES = '/pages';

const Chosen = Config.all({
	name: Config.Literals(SET_NAMES, 'DEMO_SET'),
	reference: Config.Int('DEMO_REFERENCE')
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
		return {
			main: import.meta.url,
			port: 3000,
			ports: [{ external: 8080, internal: 3000, mode: 'host' as const }],
			environment: { CLUSTER_DATABASE_URL: url },
			networks: network?.kind === 'docker' ? [{ name: network.name }] : [],
			volumes: [{ hostPath: PAGES, containerPath: PAGES, readOnly: true }]
		};
	}).pipe(Effect.provide(Database)),
	Effect.gen(function* () {
		const { fetch } = yield* DemoApi;
		const pages = yield* Effect.orDie(HttpStaticServer.make({ root: PAGES, spa: true }));
		const { name, reference } = yield* Chosen;
		const context = yield* Effect.context<Effect.Services<ReturnType<typeof load>>>();
		const seeded = yield* Effect.cachedWithTTL(
			Effect.gen(function* () {
				const set = yield* generateSet(name, reference);
				yield* load(set, reference);
				return HttpServerResponse.text(
					`${set.bookings.length} bookings around ${new Date(reference).toISOString()}`
				);
			}).pipe(Effect.orDie, Effect.provideContext(context)),
			(exit) => (Exit.isSuccess(exit) ? Duration.infinity : 0)
		);
		return {
			fetch: Effect.gen(function* () {
				const { method, url } = yield* HttpServerRequest;
				if (method === 'POST' && url === '/seed') return yield* seeded;
				return yield* url.startsWith('/api') ? fetch : pages;
			})
		};
	}).pipe(untilExit(Layer.merge(DemoHost, HttpPlatform.layer)))
) {}
