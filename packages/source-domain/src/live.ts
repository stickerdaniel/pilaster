import type { ProjectionKey } from '@alchemy.run/domain/Projection';
import type { QueryKey } from '@alchemy.run/domain/Query';
import type { Mode, ValidatorKey } from '@alchemy.run/domain/Read';
import type { ViewKey } from '@alchemy.run/domain/View';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import * as Record from 'effect/Record';
import { availableAlone, type AnyResource, type Availability } from '#repo/core/internal';
import type { Setup } from './aggregate.ts';
import type { Listed } from './origin.ts';
import { deletionIn } from './deletion.ts';
import { seesDeletion } from './references.ts';
import { pastWriterOf } from './past-live.ts';
import { readerOf, RightMissing, writerOf, type Log as LogOf, type Person } from './reader.ts';
import { RecordHidden } from './refusals.ts';
import { secretKeysOf } from './secret-service.ts';
import type { RecordStore } from './store.ts';

interface Declared {
	readonly toLayer: (build: unknown) => Layer.Layer<never>;
}

export interface Declarations {
	readonly Log: unknown;
	readonly Changes: unknown;
	readonly Rows: unknown;
	readonly reads: { readonly [read in keyof AnyResource['reads']]-?: unknown };
	readonly former: readonly unknown[];
	readonly exported: unknown;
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

const NO_ENTRIES = { entries: [] };
const WITHOUT_COMMAND_IDS: readonly Mode[] = ['get', 'watch'];

const implement = (declared: unknown, build: Effect.Effect<unknown, never, unknown>) =>
	(declared as Declared).toLayer(build);

const nothing = () => Effect.void;
const DRAINED = Effect.succeed({ write: nothing, rewrite: nothing });

export const liveOf = <N extends string>(
	{ person: asking, holds }: Setup<never, never>,
	listed: Listed,
	{ Log, Changes, Rows, reads, former, exported }: Declarations
) => {
	const { deletion, empties } = listed.origin;
	const person = asking as unknown as Effect.Effect<Person>;
	const log = Log as LogOf<N>;
	const reader = readerOf({ holds }, listed, log);
	const answer = (read: Exclude<keyof Effect.Success<typeof reader>, 'shows'>) =>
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
				Effect.all([log, reader]),
				([host, { shows }]) =>
					({ mode, key }: { readonly mode: Mode; readonly key: string }) =>
						Effect.gen(function* () {
							if (!WITHOUT_COMMAND_IDS.includes(mode)) return yield* new RecordHidden();
							const record = Option.getOrUndefined(yield* Effect.orDie(host.get(key)));
							const asker = yield* person;
							if (record && (yield* shows(asker, record))) return;
							const { entries } = record || !deletion ? NO_ENTRIES : yield* host.list(key);
							const deleted = deletion && deletionIn(entries, deletion);
							if (!deleted || !seesDeletion(holds, asker, listed, deleted.by.id))
								return yield* new RecordHidden();
						})
			)
		),
		implement(
			Rows,
			Effect.map(writerOf(listed), (write) => (empties ? { write, rewrite: nothing } : write))
		),
		listed.past
			? implement(
					listed.past.rows,
					Effect.map(pastWriterOf(listed), (write) => ({ write, rewrite: nothing }))
				)
			: Layer.empty,
		...former.map((each) => implement(each, DRAINED)),
		implement(reads.list, answer('page')),
		implement(reads.total, answer('count')),
		implement(reads.tally, answer('tally')),
		implement(reads.lastPage, answer('lastPage')),
		implement(reads.record, answer('record')),
		implement(
			reads.available,
			Effect.map(secretKeysOf(listed.origin.sighted.schema), (keys) => {
				const alone = (asker: Person) => availableAlone(listed.resource(), holds(asker as never));
				if (!keys) return () => Effect.map(person, alone);
				return () =>
					Effect.zipWith(person, keys.closed(), (asker, closed) =>
						Record.map(alone(asker) as Readonly<Record<string, Availability>>, (each) =>
							each._tag === 'Open' ? { ...each, secrets: { closed } } : each
						)
					);
			})
		),
		implement(reads.choices, answer('choices')),
		exported ? implement(exported, answer('exported')) : Layer.empty
	) as unknown as Layer.Layer<Served<N>, never, RecordStore | ViewKey<`${N}Log`>>;
};
