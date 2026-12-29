import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import { Command, Router } from 'effect/ui';
import { RouteValue } from './routes.ts';

export const Place = Schema.Struct({ route: RouteValue, index: Schema.Int });

export class MoveOn extends Command.Service<MoveOn>()('ui/MoveOn', {
	args: { index: Schema.Int, to: Schema.NullOr(RouteValue) }
}) {
	static readonly layer = this.toLayer(
		Effect.map(Router.Router, (router) => ({ index, to }) => {
			if (router.location().index !== index) return Effect.void;
			return Effect.asVoid(to === null ? router.back : router.replace(to));
		})
	);
}

export const moveOn = ({ index }: typeof Place.Type, to: typeof RouteValue.Type | null) =>
	MoveOn.make({ index, to }).pipe(Command.asNoop);
