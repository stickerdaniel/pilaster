import * as Clock from 'effect/Clock';
import type * as Context from 'effect/Context';
import * as Deferred from 'effect/Deferred';
import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import * as Redacted from 'effect/Redacted';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import type { AnyResource, Right, RunEnd } from '#repo/core/internal';
import type { Setup } from './aggregate.ts';
import { codecOfAsked } from './begin-run.ts';
import { FileWriter, StorageAway, StorageRefused } from './files/writer.ts';
import { readerOf, RightMissing, type Filtered, type Person, type Reader } from './reader.ts';
import { FieldUnseen } from './refusals.ts';
import { MOST_COUNTED, type Progress, type RunRows } from './run-rows.ts';
import type { KnownRun, Working } from './run.ts';
import type { Searched } from './search.ts';
import { rightsIn } from './standing.ts';
import type { Gives, Running, Work } from './work.ts';

const MOST_TEXT = 10_000;
const MOST_SAID = 300;

export interface WorkDoing {
	readonly rightsFor: (run: KnownRun, read: readonly string[]) => readonly Right[];
	readonly working: Working;
	readonly work: Work;
}

export interface Attempt {
	readonly key: string;
	readonly taken: number;
	readonly run: KnownRun;
	readonly offered: WorkDoing;
	readonly asker: Effect.Effect<Person | RunEnd | { readonly away: true }>;
}

export interface Given {
	readonly rows: RunRows;
	readonly pace: Readonly<Record<'read' | 'silent' | 'attempt' | 'away', number>>;
}

type Said = RunEnd | { readonly away: true; readonly rest?: number };

const failed = (reason: NonNullable<RunEnd['reason']>): RunEnd => ({ how: 'failed', reason });

const tookTooLong: RunEnd = { how: 'stopped', reason: { _tag: 'TookTooLong' } };

const wholeOf = (count: number) => (count > 0 ? Math.min(Math.floor(count), MOST_COUNTED) : 0);

export const worksOf = Effect.fnUntraced(function* (
	{ session, holds }: Pick<Setup<never, never>, 'session' | 'holds'>,
	{
		works,
		searched
	}: { readonly works: readonly Working[]; readonly searched: readonly Searched[] },
	{ rows, pace }: Given
) {
	const storage = yield* Effect.serviceOption(FileWriter);
	const readers = new Map<string, Reader>(
		works.length === 0
			? []
			: yield* Effect.forEach(searched, ({ listed, log }) =>
					Effect.map(
						readerOf({ holds }, listed, log),
						(reader) => [listed.resourceName, reader] as const
					)
				)
	);
	const doings = yield* Effect.forEach(works, (working) => {
		const { listed, action } = working;
		const own = [session, ...rightsIn(action.command.middleware)];
		const rightsFor: WorkDoing['rightsFor'] = (_, read) => [
			...own,
			...searched.flatMap(({ listed }) => {
				const { right } = listed.resource();
				return read.includes(listed.resourceName) ? [right.list, right.record] : [];
			})
		];
		return Effect.map(
			action.works as Context.Key<never, Work>,
			(work) =>
				[
					listed.resourceName,
					action.actionName,
					{ working, work, rightsFor } satisfies WorkDoing
				] as const
		);
	});

	const begun = Effect.fnUntraced(function* ({ key, taken, run, offered, asker }: Attempt) {
		const { action } = offered.working;
		const stopped = yield* Deferred.make<Said>();
		const stop = (said: Said) => Effect.andThen(Deferred.succeed(stopped, said), Effect.never);
		const steps = new Set<string>();
		const from = yield* Clock.currentTimeMillis;
		let heardAt = from;
		let moved: Progress | null = null;
		const heard = Effect.map(Clock.currentTimeMillis, (now) => void (heardAt = now));

		const person: Effect.Effect<Person> = Effect.gen(function* () {
			while (true) {
				const found = yield* asker;
				if ('how' in found) return yield* stop(found);
				if (!('away' in found)) return found;
				yield* heard;
				yield* Effect.sleep('1 second');
			}
		});

		const rowsIn = ({ resourceName }: AnyResource, filters: Filtered['filters'] = {}) => {
			const reader = readers.get(resourceName);
			if (!reader)
				return Stream.die(
					`${action.actionName} reads ${resourceName}, which is no resource of this model. Give it to Records.all`
				);
			const pageAfter = Effect.fnUntraced(function* (id: string | null, at: number) {
				const asker = yield* person;
				if (id === null) yield* rows.reads(key, resourceName);
				return yield* reader.seen(asker, { search: '', filters, id, at, take: pace.read }).pipe(
					Effect.catch((failure) => {
						if (failure instanceof RightMissing)
							return stop({ how: 'stopped', reason: { _tag: 'RightGone' } });
						return failure instanceof FieldUnseen
							? stop({ how: 'refused', reason: { _tag: 'FieldUnseen', field: failure.field } })
							: Effect.die(failure);
					})
				);
			});
			return Stream.unwrap(
				Effect.map(Clock.currentTimeMillis, (at) =>
					Stream.paginate(null as string | null, (id) =>
						Effect.map(
							pageAfter(id, at),
							(found) =>
								[
									found,
									found.length < pace.read
										? Option.none<string>()
										: Option.fromUndefinedOr(found.at(-1)?.id)
								] as const
						)
					)
				)
			).pipe(Stream.tap(() => heard));
		};

		const step: Running<never>['step'] = (name, schema, execute) =>
			Effect.gen(function* () {
				if (steps.has(name))
					return yield* Effect.die(
						`${action.actionName} has two steps named ${name}. Give each a name of its own`
					);
				steps.add(name);
				const codec = Schema.fromJsonString(Schema.toCodecJson(schema));
				const kept = yield* rows.answer(key, name);
				const known = kept === null ? Option.none() : yield* readBack(codec, kept);
				yield* heard;
				if (Option.isSome(known)) return known.value;
				const answer = yield* Effect.onError(execute, () => Effect.sync(() => steps.delete(name)));
				yield* heard;
				const text = yield* Effect.orDie(Schema.encodeEffect(codec)(answer));
				const isKept = yield* rows.remember(key, taken, name, text);
				return isKept ? answer : yield* stop({ away: true });
			});

		const running = {
			person,
			rows: rowsIn,
			step,
			progress: (done: number, of: number) =>
				Effect.andThen(
					heard,
					Effect.sync(() => {
						const goal = wholeOf(of);
						moved = { done: Math.min(wholeOf(done), goal), of: goal };
					})
				)
		} as unknown as Running<never>;

		const finished = (result: Parameters<RunRows['finish']>[2]) =>
			Effect.map(rows.finish(key, taken, result), (isDone): Said =>
				isDone ? { how: 'done', reason: null } : { away: true }
			);

		const written = Effect.fnUntraced(function* ({ name, type, content }: Gives['file']) {
			if (Option.isNone(storage))
				return yield* Effect.die(
					`${action.actionName} gives a file, and nobody provides the storage for it`
				);
			const file = `works/${crypto.randomUUID()}`;
			if (!(yield* rows.writes(key, taken, file))) return { away: true } as const;
			const said = yield* storage.value
				.write({ key: file, type, content: Stream.tap(content, () => heard) })
				.pipe(
					Effect.flatMap((size) => finished({ name, type, size, file })),
					Effect.catch((failure): Effect.Effect<Said, unknown> => {
						if (failure instanceof StorageAway)
							return Effect.as(Effect.logWarning(`The run ${key} waits for the storage`, failure), {
								away: true,
								rest: pace.away
							} as const);
						return failure instanceof StorageRefused
							? Effect.as(
									Effect.logError(`The storage refused the file of the run ${key}`, failure),
									failed({ _tag: 'StorageRefused', said: failure.reason.slice(0, MOST_SAID) })
								)
							: Effect.fail(failure);
					}),
					Effect.onError(() => rows.spend(key, file))
				);
			if ('how' in said && said.how === 'done') return said;
			yield* rows.spend(key, file);
			return said;
		});

		const made = Effect.gen(function* () {
			const input = yield* Effect.option(Schema.decodeEffect(codecOfAsked(action))(run.input));
			if (Option.isNone(input))
				return { how: 'stopped', reason: { _tag: 'ActionGone' } } satisfies RunEnd;
			const result = yield* offered.work(input.value as never, running);
			if (typeof result !== 'string') return yield* written(result);
			const size = new TextEncoder().encode(result).length;
			if (size <= MOST_TEXT) return yield* finished({ text: result });
			yield* Effect.logError(
				`${action.actionName} gave a text of ${size} bytes, and a text has at most ${MOST_TEXT}. Give it as a file`
			);
			return failed({ _tag: 'Died' });
		});

		const stoodStill = Effect.gen(function* () {
			while (true) {
				const now = yield* Clock.currentTimeMillis;
				if (now - heardAt >= pace.silent) return failed({ _tag: 'StoodStill' });
				if (now - from >= pace.attempt) return tookTooLong;
				yield* Effect.sleep('1 second');
			}
		});

		return {
			moved: () => moved,
			made: Effect.orDie(made),
			ended: Effect.raceFirst(Deferred.await(stopped), stoodStill)
		};
	});

	const dropped = Effect.fnUntraced(function* (key: string, isLast: boolean) {
		const files = yield* rows.spentFiles(key);
		if (files.length === 0) return true;
		if (Option.isNone(storage)) {
			yield* Effect.logWarning(
				`Files of a run stay, because nobody provides their storage: ${files.join(', ')}`
			);
			return false;
		}
		const removed = yield* Effect.forEach(files, (file) =>
			storage.value.remove(file).pipe(
				Effect.timeout('30 seconds'),
				Effect.andThen(isLast ? rows.fileGone(key, file) : Effect.void),
				Effect.as(true),
				Effect.catchCause((cause) =>
					Effect.as(Effect.logWarning(`The storage did not remove the file ${file}`, cause), false)
				)
			)
		);
		return removed.every(Boolean);
	});

	return { doings, begun, dropped };
});

export const openedFor = (rows: RunRows) =>
	Effect.map(Effect.serviceOption(FileWriter), (storage) =>
		Effect.fnUntraced(function* (key: string) {
			const { result, erased } = yield* rows.result(key);
			if (result === null) {
				const ended = yield* rows.ended(key);
				return ended?.how === 'done' && erased ? ({ _tag: 'Erased' } as const) : null;
			}
			if ('text' in result) return { _tag: 'Text', text: result.text } as const;
			if (Option.isNone(storage))
				return yield* Effect.die('A run has a file, and nobody provides its storage');
			const { name, type, size, file } = result;
			const address = yield* Effect.orDie(
				storage.value.open({ key: file, name, type, saves: true })
			);
			return { _tag: 'File', name, type, size, address: Redacted.value(address) } as const;
		})
	);

const readBack = <A, I>(codec: Schema.Codec<A, I>, kept: I) =>
	Effect.option(Schema.decodeEffect(codec)(kept));
