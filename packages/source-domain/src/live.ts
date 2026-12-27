import type * as Domain from '@alchemy.run/domain';
import type { ProjectionKey } from '@alchemy.run/domain/Projection';
import type { QueryKey } from '@alchemy.run/domain/Query';
import type { Mode, ValidatorKey } from '@alchemy.run/domain/Read';
import type { ViewKey } from '@alchemy.run/domain/View';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import { availableAlone, type AnyResource } from '#repo/core/internal';
import type { Setup } from './aggregate.ts';
import type { Listed } from './origin.ts';
import { readerOf, RightMissing, writerOf, type Log as LogOf, type Person } from './reader.ts';
import { RecordHidden } from './refusals.ts';
import { isInSight } from './sight.ts';
import type { RecordStore } from './store.ts';

interface Declared {
	readonly toLayer: (build: unknown, options?: Domain.Projection.Options) => Layer.Layer<never>;
}

export interface Declarations {
	readonly Log: unknown;
	readonly Changes: unknown;
	readonly Rows: unknown;
	readonly reads: { readonly [read in keyof AnyResource['reads']]-?: unknown };
	readonly version: number;
}

type Served<N extends string> =
	| ValidatorKey<`${N}Log`>
	| ValidatorKey<`${N}Changes`>
	| ProjectionKey<`${N}Rows`>
	| QueryKey<`${N}Page`>
	| QueryKey<`${N}Count`>
	| QueryKey<`${N}Tally`>
	| QueryKey<`${N}LastPage`>
	| QueryKey<`${N}Details`>
	| QueryKey<`${N}Actions`>
	| QueryKey<`${N}Choices`>;

const WITHOUT_COMMAND_IDS: readonly Mode[] = ['get', 'watch'];

const implement = (
	declared: unknown,
	build: Effect.Effect<unknown, never, unknown>,
	options?: Domain.Projection.Options
) => (declared as Declared).toLayer(build, options);

export const liveOf = <N extends string>(
	{ person: asking, holds }: Setup<never, never>,
	listed: Listed,
	{ Log, Changes, Rows, reads, version }: Declarations
) => {
	const { sighted } = listed.origin;
	const person = asking as unknown as Effect.Effect<Person>;
	const log = Log as LogOf<N>;
	const reader = readerOf({ holds }, listed, log);
	const answer = (read: keyof Effect.Success<typeof reader>) =>
		Effect.map(reader, (built) => {
			const ask = built[read] as (asker: Person, input: never) => Effect.Effect<unknown, unknown>;
			return (input: never) =>
				Effect.flatMap(person, (asker) => ask(asker, input)).pipe(
					Effect.catch((failure) =>
						failure instanceof RightMissing ? Effect.die(failure) : Effect.fail(failure)
					)
				);
		});

	return Layer.mergeAll(
		implement(
			Log,
			Effect.succeed(() => new RecordHidden())
		),
		implement(
			Changes,
			Effect.map(
				log,
				(host) =>
					({ mode, key }: { readonly mode: Mode; readonly key: string }) =>
						Effect.gen(function* () {
							if (!WITHOUT_COMMAND_IDS.includes(mode)) return yield* new RecordHidden();
							const record = Option.getOrUndefined(yield* Effect.orDie(host.get(key)));
							if (!record || !isInSight(sighted, yield* person, record))
								return yield* new RecordHidden();
						})
			)
		),
		implement(Rows, writerOf(listed), { version }),
		implement(reads.list, answer('page')),
		implement(reads.total, answer('count')),
		implement(reads.tally, answer('tally')),
		implement(reads.lastPage, answer('lastPage')),
		implement(reads.record, answer('record')),
		implement(
			reads.available,
			Effect.succeed(() =>
				Effect.map(person, (asker) => availableAlone(listed.resource(), holds(asker as never)))
			)
		),
		implement(reads.choices, answer('choices'))
	) as unknown as Layer.Layer<Served<N>, never, RecordStore | ViewKey<`${N}Log`>>;
};
