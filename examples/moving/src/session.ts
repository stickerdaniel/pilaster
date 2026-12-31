import * as Domain from '@alchemy.run/domain';
import * as RpcMiddleware from 'effect/rpc/RpcMiddleware';
import * as Schema from 'effect/Schema';

export class CurrentPerson extends Domain.RequestContext<CurrentPerson>()(
	'CurrentPerson',
	Schema.Struct({ id: Schema.String, name: Schema.String })
) {}

export class SessionEnded extends Schema.TaggedError<SessionEnded>()('SessionEnded', {}) {}

export class SignedIn extends RpcMiddleware.Service<SignedIn, { provides: CurrentPerson }>()(
	'SignedIn',
	{ error: SessionEnded, requiredForClient: true }
) {}
