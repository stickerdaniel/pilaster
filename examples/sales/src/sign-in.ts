import { randomUUID } from 'node:crypto';
import * as Effect from 'effect/Effect';
import * as HttpRouter from 'effect/http/HttpRouter';
import * as HttpServerRequest from 'effect/http/HttpServerRequest';
import * as HttpServerResponse from 'effect/http/HttpServerResponse';
import * as Layer from 'effect/Layer';
import { Credentials, CurrentPerson, PEOPLE, Session, SessionEnded, SignedIn } from './session.ts';

const ACCOUNTS = [
	{ email: 'ada@example.com', password: 'lovelace', person: 'ada' },
	{ email: 'grace@example.com', password: 'hopper', person: 'grace' }
];
const sessions = new Map<string, string>();

export const openSession = (person: string) => {
	const token = randomUUID();
	sessions.set(token, person);
	return token;
};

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
		return yield* HttpServerResponse.schemaJson(Session)({ person, token: openSession(person.id) });
	}).pipe(
		Effect.catchTag('SchemaError', () => Effect.succeed(HttpServerResponse.empty({ status: 400 })))
	)
);

export const CloseSession = HttpRouter.add(
	'POST',
	'/api/sign-out',
	Effect.map(HttpServerRequest.HttpServerRequest, ({ headers }) => {
		sessions.delete(headers['session'] ?? '');
		return HttpServerResponse.empty();
	})
);

export const SignedInLive = Layer.succeed(SignedIn, (effect, { headers }) => {
	const person = PEOPLE.find(({ id }) => id === sessions.get(headers['session'] ?? ''));
	return person ? Effect.provideService(effect, CurrentPerson, person) : new SessionEnded();
});
