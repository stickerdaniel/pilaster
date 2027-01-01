import * as Effect from 'effect/Effect';
import { identity } from 'effect/Function';
import * as Schema from 'effect/Schema';
import { Command, type Query } from 'effect/ui';
import { Opens, type AnyResource } from '#repo/core/internal';
import type { Places } from '../resource/panel-queries.ts';
import type { Asks } from '../resource/resource-queries.ts';
import { RouteValue } from './routes.ts';

const ANSWERED_WITHIN = '30 seconds';

export class FindPlace extends Command.Service<FindPlace>()('ui/FindPlace', {
	args: { opens: Opens, person: Schema.String, holds: Schema.Boolean },
	success: Schema.NullOr(RouteValue)
}) {}

const inPlace = Effect.context<Asks<AnyResource, 'ReadRecord'> | Query.Cache>();

export const findsPlaces = (places: Places) =>
	FindPlace.toLayer(
		Effect.map(
			inPlace,
			(context) =>
				({ opens, person, holds }) =>
					Effect.tryPromise(() => import('./opening.ts')).pipe(
						Effect.flatMap(({ routeAfter }) => routeAfter(places, person, opens, holds)),
						holds ? Effect.timeout(ANSWERED_WITHIN) : identity,
						Effect.orElseSucceed(() => null),
						Effect.provideContext(context)
					)
		)
	);
