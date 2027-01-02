import * as Effect from 'effect/Effect';
import * as HttpRouter from 'effect/http/HttpRouter';
import * as HttpServerRequest from 'effect/http/HttpServerRequest';
import * as HttpServerResponse from 'effect/http/HttpServerResponse';
import * as Layer from 'effect/Layer';
import { accounts } from './accounts.ts';
import { Credentials, CurrentPerson, Session, SessionEnded, SignedIn } from './session.ts';
import { sessions } from './session-store.ts';

export const OpenSession = HttpRouter.add(
	'POST',
	'/api/sign-in',
	Effect.gen(function* () {
		const { email, password } = yield* HttpServerRequest.schemaBodyJson(Credentials);
		const person = yield* accounts.signIn(email, password);
		if (!person) return HttpServerResponse.empty({ status: 401 });
		const token = yield* sessions.open(person.id);
		return yield* HttpServerResponse.schemaJson(Session)({ person, token });
	}).pipe(
		Effect.catchTag('SchemaError', () => Effect.succeed(HttpServerResponse.empty({ status: 400 })))
	)
);

export const CloseSession = HttpRouter.add(
	'POST',
	'/api/sign-out',
	Effect.flatMap(HttpServerRequest.HttpServerRequest, ({ headers }) =>
		Effect.as(sessions.close(headers['session'] ?? ''), HttpServerResponse.empty())
	)
);

export const SignedInLive = Layer.succeed(SignedIn, (effect, { headers }) =>
	sessions.personOf(headers['session'] ?? '').pipe(
		Effect.flatMap(accounts.find),
		Effect.flatMap((person) =>
			person ? Effect.provideService(effect, CurrentPerson, person) : new SessionEnded()
		)
	)
);
