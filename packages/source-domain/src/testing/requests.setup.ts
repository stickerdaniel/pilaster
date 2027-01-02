import { Internals } from '@alchemy.run/domain/Model';
import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Effectable from 'effect/Effectable';

const isGivenByPlatform = (key: string) => key.startsWith('effect/');

const withoutServer =
	(server: Context.Context<never>) =>
	(request: Context.Context<never>): Context.Context<never> =>
		Context.makeUnsafe(
			new Map(
				[...request.mapUnsafe].filter(
					([key, service]) => isGivenByPlatform(key) || server.mapUnsafe.get(key) !== service
				)
			)
		);

const asOverHttp = (internals: Internals['Service'], server: Context.Context<never>) => {
	const alone = withoutServer(server);
	return {
		...internals,
		commands: new Map(
			[...internals.commands].map(([tag, aggregate]) => [
				tag,
				{
					...aggregate,
					send: (...sent: Parameters<typeof aggregate.send>) =>
						Effect.updateContext(aggregate.send(...sent), alone)
				}
			])
		),
		queries: new Map(
			[...internals.queries].map(([name, query]) => [
				name,
				{
					run: (...asked: Parameters<typeof query.run>) =>
						Effect.updateContext(query.run(...asked), alone)
				}
			])
		)
	};
};

Object.assign(
	Internals,
	Effectable.Prototype<typeof Internals>({
		label: 'Service',
		evaluate: ({ context }) =>
			Effect.succeed(asOverHttp(Context.getUnsafe(context, Internals), context))
	})
);
