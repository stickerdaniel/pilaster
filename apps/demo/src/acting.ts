import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Headers from 'effect/http/Headers';
import * as Layer from 'effect/Layer';
import * as RpcMiddleware from 'effect/rpc/RpcMiddleware';
import * as Schema from 'effect/Schema';

const HEADER = 'acting-person';

export class CurrentPerson extends Domain.RequestContext<CurrentPerson>()(
	'Demo/CurrentPerson',
	Schema.Struct({ id: Schema.String })
) {}

export class ActingPerson extends RpcMiddleware.Service<
	ActingPerson,
	{ provides: CurrentPerson }
>()('Demo/ActingPerson', { requiredForClient: true }) {}

const personOf = Schema.decodeUnknownEffect(Schema.Struct({ [HEADER]: Schema.String }));

export const ActingPersonLive = Layer.succeed(
	ActingPerson,
	Effect.fn(function* (effect, { headers }) {
		const { [HEADER]: id } = yield* Effect.orDie(personOf(headers));
		return yield* Effect.provideService(effect, CurrentPerson, { id });
	})
);

export const actAs = (personId: string) =>
	RpcMiddleware.layerClient(ActingPerson, ({ request, next }) =>
		next({ ...request, headers: Headers.set(request.headers, HEADER, personId) })
	);
