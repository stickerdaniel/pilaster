import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import * as Domain from '@alchemy.run/domain';
import * as NodeHttpServer from '@effect/platform-node/NodeHttpServer';
import * as NodeRuntime from '@effect/platform-node/NodeRuntime';
import * as Effect from 'effect/Effect';
import * as HttpRouter from 'effect/http/HttpRouter';
import * as HttpServerRequest from 'effect/http/HttpServerRequest';
import * as HttpServerResponse from 'effect/http/HttpServerResponse';
import * as Layer from 'effect/Layer';
import { RecordStore } from 'admin-panel/domain';
import { Credentials, CurrentPerson, PEOPLE, SessionEnded, SignedIn } from './session.ts';
import { resources, Shop, ShopApi } from './shop.ts';

const ACCOUNTS = [{ email: 'ada@example.com', password: 'lovelace', person: 'ada' }];
const sessions = new Map<string, string>();

const OpenSession = HttpRouter.add(
	'POST',
	'/api/sign-in',
	Effect.gen(function* () {
		const given = yield* HttpServerRequest.schemaBodyJson(Credentials);
		const account = ACCOUNTS.find(
			({ email, password }) => email === given.email && password === given.password
		);
		if (!account) return HttpServerResponse.empty({ status: 401 });
		const token = randomUUID();
		sessions.set(token, account.person);
		return yield* HttpServerResponse.json({ person: account.person, token });
	})
);

const SignedInLive = Layer.succeed(SignedIn, (effect, { headers }) => {
	const person = PEOPLE.find(({ id }) => id === sessions.get(headers['session'] ?? ''));
	return person ? Effect.provideService(effect, CurrentPerson, person) : new SessionEnded();
});

const ShopLive = Shop.layer(resources.layer).pipe(
	Layer.provide([Domain.InMemory, RecordStore.layerMemory]),
	Layer.provideMerge(SignedInLive)
);

const Api = Layer.unwrap(Effect.map(ShopApi, ({ fetch }) => HttpRouter.add('*', '/api/*', fetch)));

HttpRouter.serve(Layer.merge(OpenSession, Api)).pipe(
	Layer.provide(ShopLive),
	Layer.provide(
		NodeHttpServer.layer(createServer, {
			host: '127.0.0.1',
			port: Number(process.env['PORT'] ?? 3000)
		})
	),
	Layer.launch,
	NodeRuntime.runMain
);
