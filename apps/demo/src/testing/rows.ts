import type * as Domain from '@alchemy.run/domain';
import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';

export interface Receipt {
	readonly stream: string;
	readonly version: number;
}
interface Progress {
	readonly caughtUp: (receipt: Receipt) => Effect.Effect<void, unknown>;
}
type Command = (
	...sent: readonly unknown[]
) => Effect.Effect<{ readonly commits: readonly Receipt[] }, unknown, unknown>;

const written = new WeakMap<Context.Context<never>, Map<string, Receipt>>();

const writtenIn = (services: Context.Context<never>) => {
	const known = written.get(services);
	if (known) return known;
	const receipts = new Map<string, Receipt>();
	written.set(services, receipts);
	return receipts;
};

export const noteCommits = (services: Context.Context<never>, commits: readonly Receipt[]) => {
	const receipts = writtenIn(services);
	for (const receipt of commits)
		if (receipt.version > (receipts.get(receipt.stream)?.version ?? 0))
			receipts.set(receipt.stream, receipt);
};

export const withRows = <Client extends object, R>(
	client: Client,
	{ commands, serves, model }: Domain.Api.Any,
	services: Context.Context<R>
): Client => {
	const progress = model.definitions.projections.map((projection) =>
		Context.getUnsafe(services, projection.Progress as Context.Key<unknown, Progress>)
	);
	const untilRead = (commits: readonly Receipt[]) =>
		Effect.forEach(
			commits.flatMap((receipt) => progress.map(({ caughtUp }) => caughtUp(receipt))),
			Effect.orDie,
			{ concurrency: 'unbounded', discard: true }
		);
	const receipts = writtenIn(services);
	const pageIsRead = Effect.suspend(() => {
		const commits = [...receipts.values()];
		return Effect.andThen(
			untilRead(commits),
			Effect.sync(() => {
				for (const receipt of commits)
					if (receipts.get(receipt.stream) === receipt) receipts.delete(receipt.stream);
			})
		);
	});
	const calls = client as Readonly<Record<string, Command>>;
	const reads = serves.flatMap((served) => {
		if (served.kind !== 'Query') return [];
		const call = calls[served.queryName];
		if (!call) return [];
		const ask: Command = (...asked) => Effect.andThen(pageIsRead, call(...asked));
		return [[served.queryName, Object.assign(ask, call)] as const];
	});
	const waiting = commands.flatMap(({ tag }) => {
		const call = calls[tag];
		if (!call) return [];
		const send: Command = (...sent) =>
			Effect.tap(call(...sent), ({ commits }) => untilRead(commits));
		return [[tag, send] as const];
	});
	return { ...client, ...Object.fromEntries([...reads, ...waiting]) };
};
