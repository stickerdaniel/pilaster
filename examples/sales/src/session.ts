import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Headers from 'effect/http/Headers';
import * as RpcMiddleware from 'effect/rpc/RpcMiddleware';
import * as Schema from 'effect/Schema';

const Person = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	role: Schema.Literals(['office', 'warehouse'])
});
export const PEOPLE: ReadonlyArray<typeof Person.Type> = [
	{ id: 'ada', name: 'Ada', role: 'office' },
	{ id: 'grace', name: 'Grace', role: 'warehouse' }
];

export class CurrentPerson extends Domain.RequestContext<CurrentPerson>()(
	'CurrentPerson',
	Person
) {}

export class SessionEnded extends Schema.TaggedError<SessionEnded>()('SessionEnded', {}) {}

export class SignedIn extends RpcMiddleware.Service<SignedIn, { provides: CurrentPerson }>()(
	'SignedIn',
	{ error: SessionEnded, requiredForClient: true }
) {}

export const Credentials = Schema.Struct({ email: Schema.String, password: Schema.String });
export const Session = Schema.Struct({ person: Person, token: Schema.String });

export const withToken = (token: Effect.Effect<string>) =>
	RpcMiddleware.layerClient(SignedIn, ({ request, next }) =>
		Effect.flatMap(token, (token) =>
			next({ ...request, headers: Headers.set(request.headers, 'session', token) })
		)
	);
