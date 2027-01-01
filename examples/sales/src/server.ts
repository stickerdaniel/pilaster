import { createServer } from 'node:http';
import * as Domain from '@alchemy.run/domain';
import * as NodeHttpServer from '@effect/platform-node/NodeHttpServer';
import * as NodeRuntime from '@effect/platform-node/NodeRuntime';
import * as Effect from 'effect/Effect';
import * as HttpRouter from 'effect/http/HttpRouter';
import * as Layer from 'effect/Layer';
import { RecordStore } from 'pilaster/domain';
import { PeopleLive } from './people.ts';
import { resources, Shop, ShopApi } from './shop.ts';
import { CloseSession, OpenSession, SignedInLive } from './sign-in.ts';
import { stock } from './stock.ts';

const ShopLive = resources.guards.pipe(
	Layer.provideMerge(Shop.layer(resources.layer)),
	Layer.provide([Domain.InMemory, RecordStore.layerMemory]),
	Layer.provide(PeopleLive),
	Layer.provideMerge(SignedInLive)
);

const Api = Layer.unwrap(Effect.map(ShopApi, ({ fetch }) => HttpRouter.add('*', '/api/*', fetch)));

HttpRouter.serve(Layer.mergeAll(OpenSession, CloseSession, Api, Layer.effectDiscard(stock))).pipe(
	Layer.provide(ShopLive),
	Layer.provide(
		NodeHttpServer.layer(createServer, {
			host: '127.0.0.1',
			port: Number(process.env['PORT'] ?? 3000),
			gracefulShutdownTimeout: '2 seconds'
		})
	),
	Layer.launch,
	NodeRuntime.runMain
);
