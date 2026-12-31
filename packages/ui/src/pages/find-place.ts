import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import { Command, type Query } from 'effect/ui';
import { Opens, type AnyResource } from '#repo/core/internal';
import type { Places } from '../resource/panel-queries.ts';
import type { Asks } from '../resource/resource-queries.ts';
import { RouteValue } from './routes.ts';

export class FindPlace extends Command.Service<FindPlace>()('ui/FindPlace', {
	args: { opens: Opens, person: Schema.String },
	success: Schema.NullOr(RouteValue)
}) {}

const inPlace = Effect.context<Asks<AnyResource, 'ReadRecord'> | Query.Cache>();

export const findsPlaces = (places: Places) =>
	FindPlace.toLayer(
		Effect.map(
			inPlace,
			(context) =>
				({ opens, person }) =>
					Effect.tryPromise(() => import('./opening.ts')).pipe(
						Effect.flatMap(({ routeAfter }) => routeAfter(places, person, opens)),
						Effect.orElseSucceed(() => null),
						Effect.provideContext(context)
					)
		)
	);
