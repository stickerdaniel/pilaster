import * as Effect from 'effect/Effect';
import * as HttpRouter from 'effect/http/HttpRouter';
import * as HttpServerRequest from 'effect/http/HttpServerRequest';
import * as HttpServerResponse from 'effect/http/HttpServerResponse';
import * as Layer from 'effect/Layer';
import { Credentials, CurrentPerson, PEOPLE, Session, SessionEnded, SignedIn } from './session.ts';
import { sessions } from './session-store.ts';

const ACCOUNTS = [{ email: 'ada@example.com', password: 'lovelace', person: 'ada' }];

export const OpenSession = HttpRouter.add(
	'POST',
	'/api/sign-in',
	Effect.gen(function* () {
		const given = yield* HttpServerRequest.schemaBodyJson(Credentials);
		const account = ACCOUNTS.find(
			({ email, password }) => email === given.email && password === given.password
		);
		const person = PEOPLE.find(({ id }) => id === account?.person);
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
	Effect.flatMap(sessions.personOf(headers['session'] ?? ''), (id) => {
		const person = PEOPLE.find((each) => each.id === id);
		return person ? Effect.provideService(effect, CurrentPerson, person) : new SessionEnded();
	})
);
