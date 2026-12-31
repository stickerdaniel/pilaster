import type * as Domain from '@alchemy.run/domain';
import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';

interface Receipt {
	readonly stream: string;
	readonly version: number;
}
interface Progress {
	readonly caughtUp: (receipt: Receipt) => Effect.Effect<void, unknown>;
}
type Command = (
	...sent: readonly unknown[]
) => Effect.Effect<{ readonly commits: readonly Receipt[] }, unknown, unknown>;

export const withRows = <Client extends object, R>(
	client: Client,
	{ commands, model }: Domain.Api.Any,
	services: Context.Context<R>
): Client => {
	const progress = model.definitions.projections.map((projection) =>
		Context.getUnsafe(services, projection.Progress as Context.Key<unknown, Progress>)
	);
	const calls = client as Readonly<Record<string, Command>>;
	const waiting = commands.flatMap(({ tag }) => {
		const call = calls[tag];
		if (!call) return [];
		const send: Command = (...sent) =>
			Effect.tap(call(...sent), ({ commits }) =>
				Effect.forEach(
					commits.flatMap((receipt) => progress.map(({ caughtUp }) => caughtUp(receipt))),
					Effect.orDie,
					{ concurrency: 'unbounded', discard: true }
				)
			);
		return [[tag, send] as const];
	});
	return { ...client, ...Object.fromEntries(waiting) };
};
