import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as HttpRouter from 'effect/http/HttpRouter';
import * as Layer from 'effect/Layer';
import { RecordStore } from 'pilaster/domain';
import { PeopleLive } from './people.ts';
import { OfficeLive } from './records.ts';
import { resources, Shop, ShopApi } from './shop.ts';
import { CloseSession, OpenSession, SignedInLive } from './sign-in.ts';
import { stock } from './stock.ts';

export const ShopLive = resources.guards.pipe(
	Layer.provideMerge(Shop.layer(resources.layer)),
	Layer.provide([Domain.InMemory, RecordStore.layerMemory, PeopleLive]),
	Layer.provideMerge([SignedInLive, OfficeLive])
);

const Api = Layer.unwrap(Effect.map(ShopApi, ({ fetch }) => HttpRouter.add('*', '/api/*', fetch)));

export const Routes = Layer.mergeAll(
	OpenSession,
	CloseSession,
	Api,
	Layer.effectDiscard(stock)
).pipe(Layer.provide(ShopLive));
