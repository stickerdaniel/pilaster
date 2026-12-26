import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Headers from 'effect/http/Headers';
import * as Layer from 'effect/Layer';
import * as RpcMiddleware from 'effect/rpc/RpcMiddleware';
import * as Schema from 'effect/Schema';

const Person = Schema.Struct({ id: Schema.String, name: Schema.String });
export const PEOPLE: ReadonlyArray<typeof Person.Type> = [{ id: 'ada', name: 'Ada' }];

export class CurrentPerson extends Domain.RequestContext<CurrentPerson>()(
	'CurrentPerson',
	Person
) {}

export class SessionEnded extends Schema.TaggedError<SessionEnded>()('SessionEnded', {}) {}

export class SignedIn extends RpcMiddleware.Service<SignedIn, { provides: CurrentPerson }>()(
	'SignedIn',
	{ error: SessionEnded, requiredForClient: true }
) {}

export const SignedInLive = Layer.succeed(SignedIn, (effect, { headers }) => {
	const person = PEOPLE.find(({ id }) => id === headers['session']);
	return person ? Effect.provideService(effect, CurrentPerson, person) : new SessionEnded();
});

export const withToken = (token: Effect.Effect<string>) =>
	RpcMiddleware.layerClient(SignedIn, ({ request, next }) =>
		Effect.flatMap(token, (token) =>
			next({ ...request, headers: Headers.set(request.headers, 'session', token) })
		)
	);
