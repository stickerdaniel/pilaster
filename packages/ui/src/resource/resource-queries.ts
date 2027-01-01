import * as Clock from 'effect/Clock';
import * as Context from 'effect/Context';
import * as Duration from 'effect/Duration';
import * as SecureRandom from 'effect/crypto/SecureRandom';
import * as Effect from 'effect/Effect';
import * as Base64Url from 'effect/encoding/Base64Url';
import * as Equal from 'effect/Equal';
import { memoize } from 'effect/Function';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import * as Queue from 'effect/Queue';
import * as AsyncResult from 'effect/reactivity/AsyncResult';
import * as Result from 'effect/Result';
import * as Schedule from 'effect/Schedule';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import * as Struct from 'effect/Struct';
import { Command, Query, UiSchema } from 'effect/ui';
import * as Admin from '#repo/core/internal';
import { untilAnswered, untilThere } from '../action/run.ts';
import { once, onDemand } from '../on-demand.ts';
import { Caller } from '../session/sessions.ts';
import { lineOf } from './in-line.ts';
import { ReadPulse } from './pulse.ts';
import { changedHere, heldStill } from './still.ts';

const KEY_BYTES = 24;

export const Attempt = Schema.Struct({
	commandId: Schema.String,
	newId: Schema.String,
	key: Schema.String
});
export type Attempt = typeof Attempt.Type;
export const newAttempt = Effect.sync(() => ({
	commandId: SecureRandom.uuidV4Unsafe(),
	newId: SecureRandom.uuidV4Unsafe(),
	key: Base64Url.encode(SecureRandom.randomBytesUnsafe(KEY_BYTES))
}));

const hashOf = ({ given }: Admin.AnyAction, key: string) =>
	Object.values(given).includes(Admin.NewKey)
		? Admin.keyHashOf(key).pipe(Effect.catchDefect(() => Effect.succeed(undefined)))
		: Effect.succeed(undefined);

type Reads = Admin.AnyResource['reads'];

type ReplyOf<C extends Admin.Command> = C extends Admin.Command ? Admin.Answer<C>['reply'] : never;

export const isFinal = ({ _tag }: { readonly _tag: string }) =>
	_tag === 'Denied' || _tag === 'Rejected';

export const refusalIn = (
	result: AsyncResult.AsyncResult<unknown, { readonly _tag: string }>
): 'Denied' | 'Rejected' | undefined => {
	const failure = Option.getOrUndefined(AsyncResult.error(result));
	if (!failure || !isFinal(failure)) return undefined;
	return failure._tag === 'Denied' ? 'Denied' : 'Rejected';
};

const RETRY = '2 seconds';

const whileVisible = <A, E, R>(changes: Stream.Stream<A, E, R>) =>
	Stream.callback<boolean>((queue) =>
		Effect.flatMap(Query.Visibility, ({ get, subscribe }) =>
			Effect.acquireRelease(
				Effect.sync(() => {
					Queue.offerUnsafe(queue, get());
					return subscribe((visible) => Queue.offerUnsafe(queue, visible));
				}),
				(release) => Effect.sync(release)
			)
		)
	).pipe(Stream.switchMap((visible) => (visible ? changes : Stream.never)));

const untilReachable = (result: AsyncResult.AsyncResult<unknown, { readonly _tag: string }>) =>
	AsyncResult.isFailure(result) &&
	Option.exists(AsyncResult.error(result), ({ _tag }) => _tag === 'Unknown' || _tag === 'TimedOut')
		? RETRY
		: undefined;

const fresh = { staleTime: 0, refetchInterval: untilReachable } as const;

export interface Timed {
	readonly readAgainIn?: number | undefined;
	readonly behindSince?: number | undefined;
}
export const Timed = {
	readAgainIn: Schema.optional(Schema.Number),
	behindSince: Schema.optional(Schema.Number)
};

export const timed = {
	staleTime: 0,
	refetchInterval: (
		result:
			| AsyncResult.Success<Timed | null, { readonly _tag: string }>
			| AsyncResult.Failure<Timed | null, { readonly _tag: string }>
	) => (AsyncResult.isSuccess(result) ? result.value?.readAgainIn : untilReachable(result))
} as const;

type Tallied = Pick<Admin.TallyWithEach, 'figure' | 'each'> & Timed;

const live = {
	staleTime: 0,
	refetchInterval: (
		result:
			| AsyncResult.Success<Tallied, { readonly _tag: string }>
			| AsyncResult.Failure<Tallied, { readonly _tag: string }>
	) => {
		if (refusalIn(result)) return undefined;
		if (AsyncResult.isSuccess(result) && result.value.readAgainIn) return result.value.readAgainIn;
		const isTrend =
			AsyncResult.isSuccess(result) && (result.value.figure?.steps.length || result.value.each);
		return isTrend ? '1 minute' : '5 seconds';
	}
} as const;

export const MINUTE = 60_000;
const [SECOND, DAY] = [1000, 24 * 60 * MINUTE];
const EACH_ROUND = 15 * SECOND;

export const timeOf = (rows: ReadonlyArray<{ readonly available: object }>, latest = DAY) =>
	Effect.map(Clock.currentTimeMillis, (now): Timed => {
		const next = Admin.nextChangeIn(rows.map(({ available }) => available));
		if (next === undefined) return latest === DAY ? {} : { readAgainIn: latest };
		return { readAgainIn: Math.min(Math.max(next - now, SECOND), latest) };
	});

export const readTimed = <A, E, R>(
	read: Effect.Effect<A, E, R>,
	timeFor: (answer: A) => Effect.Effect<Timed> = () => Effect.succeed({})
) =>
	Effect.gen(function* () {
		let behindSince = Infinity;
		const answer = yield* Effect.provideService(read, Admin.Behind, (since) => {
			behindSince = Math.min(behindSince, since);
		});
		const time = yield* timeFor(answer);
		if (behindSince === Infinity) return { answer, time };
		const readAgainIn = Math.min(time.readAgainIn ?? Infinity, Duration.toMillis(RETRY));
		return { answer, time: { readAgainIn, behindSince } };
	});

export const failureSchema = <R extends Admin.AnyResource, Read extends keyof Reads>(
	{ reads }: R,
	read: Read
) => {
	const refused = reads[read]?.middleware.map(({ error }) => error) ?? [];
	return Schema.Union([
		Schema.TaggedStruct('Denied', {
			rights: Schema.Array(Schema.String),
			error: Schema.Union(refused)
		}),
		Schema.TaggedStruct('Rejected', { rejection: Schema.Unknown }),
		Schema.TaggedStruct('Unknown', {}),
		Schema.TaggedStruct('TimedOut', {}),
		Schema.TaggedStruct('CursorRefused', {})
	]) as unknown as Schema.Codec<Admin.ReadFailure<R, Read>>;
};

const filteredFields = (resource: Admin.AnyResource) => ({
	lens: Schema.optionalKey(Schema.String),
	search: Schema.String,
	filters: Schema.Struct(
		Object.fromEntries(
			[
				...Admin.filterableIn(resource),
				...Admin.narrowedOf(resource).flatMap(({ filters }) => filters)
			].map((field) => [field, Schema.optional(Schema.Array(Admin.filterValueOf(resource, field)))])
		)
	)
});

export const rowFields = (resource: Admin.AnyResource) => {
	const actions = Admin.actionsOf(resource).filter(({ on }) => on);
	return {
		record: Schema.Struct(Struct.map(resource.schema.fields, Schema.optionalKey)),
		withheld: Schema.optional(Schema.Array(Schema.String)),
		locked: Schema.optional(Schema.Array(Schema.String)),
		labels: Schema.Record(Schema.String, Schema.String),
		deleted: Schema.optionalKey(Schema.Record(Schema.String, Schema.Array(Schema.String))),
		available: Admin.AvailableIn(actions)
	};
};

const Cursor = Schema.NullOr(Schema.String);

type ReadRows<R extends Admin.AnyResource> = Admin.RowsPage<R> &
	Timed & {
		readonly before?: string | null;
		readonly places: boolean;
	};

const schemasOf = <R extends Admin.AnyResource>(resource: R) => {
	const filtered = filteredFields(resource);
	const row = rowFields(resource);
	const counted = Schema.Struct({
		...filtered,
		by: Schema.NullOr(Schema.String),
		sum: Schema.optionalKey(Schema.String),
		average: Schema.optionalKey(Schema.String),
		last: Schema.optionalKey(Admin.Last),
		trend: Schema.optionalKey(Admin.Trend),
		each: Schema.optionalKey(Admin.ForEach)
	});
	const alone = Admin.actionsOf(resource).filter(({ on }) => !on);
	const commands = Admin.actionsOf(resource).map(({ command }) => command);
	return {
		filtered: Schema.Struct(filtered) as unknown as Schema.Codec<Admin.Filtered<R>, unknown>,
		listing: Schema.Struct({
			...filtered,
			sort: Schema.Struct({ by: Schema.String, descending: Schema.Boolean }),
			take: Admin.PageSize
		}) as unknown as Schema.Codec<Admin.Listing<R>, unknown>,
		counted: counted as unknown as Schema.Codec<Admin.Counted<R>, unknown>,
		row: Schema.Struct(row) as unknown as Schema.Codec<Admin.Row<R>, unknown>,
		page: Schema.Struct({
			entries: Schema.Array(Schema.Struct(row)),
			previous: Cursor,
			before: Schema.optional(Cursor),
			next: Cursor,
			places: Schema.Boolean,
			...Timed
		}) as unknown as Schema.Codec<ReadRows<R>, unknown>,
		found: Schema.NullOr(
			Schema.Struct({
				...row,
				removed: Schema.Boolean,
				archivedReferences: Schema.optional(
					Schema.Record(Schema.String, Schema.Array(Schema.String))
				),
				deletion: Schema.optionalKey(Admin.Deletion),
				history: Schema.Array(Admin.HistoryEntry),
				past: Schema.optionalKey(
					Schema.NullOr(
						Schema.Struct({
							values: row.record,
							labels: row.labels,
							stays: Schema.Array(Admin.Stay)
						})
					)
				),
				...Timed
			})
		) as unknown as Schema.Codec<(Admin.Found<R> & Timed) | null, unknown>,
		available: Admin.Available(
			alone.map(({ actionName }) => actionName)
		) as unknown as Schema.Codec<Admin.AvailableAlone<R>, unknown>,
		record: Schema.NullOr(resource.schema) as unknown as Schema.Codec<
			Admin.RecordOf<R['schema']> | null,
			unknown
		>,
		reply: Schema.Union([
			...commands.flatMap(({ reply }) => reply ?? []),
			Schema.Undefined
		]) as unknown as Schema.Codec<ReplyOf<Admin.ActionOf<R>['command']>, unknown>,
		rejection: Schema.Union(commands.flatMap(({ rejects }) => rejects)) as unknown as Schema.Codec<
			Admin.RejectionOf<Admin.ActionOf<R>['command']>,
			unknown
		>
	};
};

type Values = Readonly<Record<string, unknown>>;

const relationsOf = ({ schema, list, detail }: Admin.AnyResource) =>
	[...new Set([...list, ...detail])].filter(
		(field) => Admin.fieldOf(field, schema.fields[field] ?? Schema.Never).relation
	);

const labelsOf = Effect.fn(function* (
	{ choices, get }: Admin.Source<Admin.AnyResource>,
	relations: readonly string[],
	id: string,
	current: Values,
	form: string
) {
	const changed = relations.filter((field) => field in current);
	const labels = yield* Effect.forEach(
		changed,
		(field) =>
			choices(field as never, { search: '', values: current as never, form }).pipe(
				Effect.map(({ entries }) => entries.find(({ id }) => id === current[field])),
				Effect.orElseSucceed(() => undefined),
				Effect.map((choice) => (choice ? { [field]: choice.label } : {}))
			),
		{ concurrency: 'unbounded' }
	);
	const known: Record<string, string | undefined> = Object.assign({}, ...labels);
	if (Object.keys(known).length === changed.length) return known;
	const found = yield* Effect.orElseSucceed(get(id), Option.none);
	if (Option.isNone(found)) return known;
	const { record, labels: stored } = found.value;
	const agreed = changed.filter((field) => Equal.equals((record as Values)[field], current[field]));
	return { ...known, ...Struct.pick(stored as typeof known, agreed) };
});

type Reread = Query.Target & {
	readonly invalidate: () => Effect.Effect<void, never, Query.Cache>;
};

const late = new WeakMap<Admin.RecordSchema, readonly Reread[]>();
export const rereadWith = ({ schema }: Admin.AnyResource, query: Reread) => {
	late.set(schema, [...new Set([...(late.get(schema) ?? []), query])]);
};

export const rereadByConditions = (resource: Admin.AnyResource, queries: readonly Reread[]) => {
	for (const { of } of Admin.othersOf(resource))
		for (const query of queries) rereadWith(of(), query);
};

const rowsOf = (resource: Admin.AnyResource): readonly Reread[] => {
	const { ReadPage, CountRecords, FindLastPage, TallyRecords } = queriesOf(resource);
	return [ReadPage, CountRecords, FindLastPage, TallyRecords, ...(late.get(resource.schema) ?? [])];
};

export const changedBy = (resource: Admin.AnyResource): readonly Reread[] => [
	queriesOf(resource).ReadRecord,
	...[resource, ...Admin.ownListsOf(resource)].flatMap(rowsOf),
	...Admin.listsOf(resource).flatMap(({ resource: listed }) => rowsOf(listed))
];

export interface Asks<R extends Admin.AnyResource, Name extends string> {
	readonly '~ui/Asks': readonly [resource: R['resourceName'], Name];
}

export interface Followed {
	readonly record: (id: string) => Stream.Stream<never>;
	readonly others: (id: string) => Stream.Stream<never>;
}

const buildQueries = <R extends Admin.AnyResource>(
	resource: R,
	Source: ReturnType<typeof Admin.sourceServiceOf<R>>
) => {
	const name = resource.resourceName as R['resourceName'];
	const { filtered, listing, counted, row, page, found, available, record, reply, rejection } =
		schemasOf(resource);

	const ReadPage = Query.Service<Asks<R, 'ReadPage'>>()(`${name}/ReadPage`, {
		args: { listing, cursor: Admin.After },
		success: page,
		error: failureSchema(resource, 'list') as unknown as Schema.Codec<
			Admin.ListFailure<R>,
			unknown
		>,
		...timed
	});

	const CountRecords = Query.Service<Asks<R, 'CountRecords'>>()(`${name}/CountRecords`, {
		args: { filtered, except: Schema.optionalKey(Schema.Array(Schema.String)) },
		success: Schema.Struct({ count: Schema.Int, ...Timed }),
		error: failureSchema(resource, 'total'),
		...timed,
		persist: true
	});

	const FindLastPage = Query.Service<Asks<R, 'FindLastPage'>>()(`${name}/FindLastPage`, {
		args: { listing },
		success: Schema.Struct({ cursor: Cursor, ...Timed }),
		error: failureSchema(resource, 'lastPage'),
		...timed
	});

	const TallyRecords = Query.Service<Asks<R, 'TallyRecords'>>()(`${name}/TallyRecords`, {
		args: { counted },
		success: Schema.Struct({ ...Admin.TallyWithEach.fields, counted, ...Timed }),
		error: failureSchema(resource, 'tally'),
		...live
	});

	rereadByConditions(resource, [ReadPage, CountRecords, FindLastPage, TallyRecords]);

	const ReadRecord = Query.Service<Asks<R, 'ReadRecord'>>()(`${name}/ReadRecord`, {
		args: { id: Schema.String },
		success: found,
		error: failureSchema(resource, 'record'),
		...timed
	});

	const ReadEarlier = Query.Service<Asks<R, 'ReadEarlier'>>()(`${name}/ReadEarlier`, {
		args: { id: Schema.String, past: Schema.Int, turn: Schema.Int },
		success: found,
		error: failureSchema(resource, 'record'),
		...fresh,
		idleTimeToLive: 0
	});

	const ReadAvailable = Query.Service<Asks<R, 'ReadAvailable'>>()(`${name}/ReadAvailable`, {
		success: available,
		error: failureSchema(resource, 'available'),
		...fresh
	});

	const Answer = UiSchema.TaggedEnum({
		Saved: {
			reply,
			attempt: Attempt,
			at: Schema.Number,
			sent: Schema.Record(Schema.String, Schema.Unknown)
		},
		Refused: { rejection, labels: Schema.Record(Schema.String, Schema.UndefinedOr(Schema.String)) },
		Invalid: {
			inputs: Schema.Array(
				Schema.Struct({ input: Schema.String, message: Schema.UndefinedOr(Schema.String) })
			)
		},
		Denied: {},
		Unanswered: { attempt: Attempt }
	});

	const RunAction = Command.Service<Asks<R, 'RunAction'>>()(`${name}/RunAction`, {
		args: {
			action: Schema.String,
			record,
			picked: Schema.optional(Schema.Record(Schema.String, Schema.String)),
			typed: Schema.Record(Schema.String, Schema.Unknown),
			attempt: Schema.NullOr(Attempt),
			newId: Schema.optional(Schema.String),
			form: Schema.String
		},
		success: Answer,
		invalidates: () => changedBy(resource)
	});

	const Follow = Context.Service<Asks<R, 'Follow'>, Followed>()(`${name}/Follow`);
	const Holds = Context.Service<
		Asks<R, 'Holds'>,
		Effect.Effect<{
			readonly source: Admin.Source<R>;
			readonly whileSignedIn: Caller['Service']['whileSignedIn'];
		}>
	>()(`${name}/Holds`);

	const relations = relationsOf(resource);
	const references = Admin.referencesIn(resource.schema);
	const leavesOut = resource.lens !== undefined && Admin.isOwn(resource.lens);
	const ignoredIn = (
		filters: Readonly<Record<string, readonly unknown[] | undefined>>,
		rows: ReadonlyArray<{ readonly record: Values }>
	) =>
		references.find((field) => {
			const values = filters[field];
			if (!values) return false;
			return rows.some(({ record }) => {
				if (leavesOut && record[field] === undefined) return false;
				const held = [record[field] ?? []].flat();
				if (held.length > 0 && values.some(Admin.isPresent)) return false;
				return !(held.length > 0 ? held : [null]).some((id) => values.includes(id));
			});
		});

	const isLens = ({ lens }: Pick<Admin.Filtered<R>, 'lens'>) =>
		lens !== undefined || resource.lens !== undefined;

	const latestFor = (asked: Pick<Admin.Filtered<R>, 'filters' | 'lens'>) => {
		if (isLens(asked)) return EACH_ROUND;
		const isTimed = Object.entries<readonly unknown[] | undefined>(asked.filters).some(
			([field, values = []]) =>
				values.some((value) => Admin.isWhen(value) || Admin.isDuring(value)) ||
				field in resource.filterAs
		);
		return isTimed ? MINUTE : DAY;
	};

	const layer = Layer.unwrap(
		Effect.gen(function* () {
			const source = yield* Source;
			const cache = yield* Query.Cache;
			const { whileSignedIn, followSignedIn } = yield* Caller;
			const told = new Map<string, Option.Option<Admin.Found<R>>>();
			const tell = (id: string, found: Option.Option<Admin.Found<R>>) =>
				Effect.andThen(
					Effect.sync(() => told.set(id, found)),
					ReadRecord.invalidate({ id })
				).pipe(Effect.provideService(Query.Cache, cache));
			const read = (id: string) =>
				Effect.suspend(() => {
					const found = told.get(id);
					told.delete(id);
					return found ? Effect.succeed(found) : whileSignedIn(source.get(id));
				});
			const follow: Followed['record'] = (id) => {
				const changes = Stream.unwrap(
					Effect.map(
						Effect.provideService(ReadRecord.peek({ id }), Query.Cache, cache),
						(shown) =>
							source.watch?.(id, Option.getOrNull(AsyncResult.value(shown)) ?? undefined) ??
							Stream.never
					)
				);
				return followSignedIn(changes).pipe(
					Stream.tap((found) => tell(id, found)),
					Stream.catch((failure) => (isFinal(failure) ? Stream.never : Stream.fail(failure))),
					Stream.concat(Stream.fail({ _tag: 'Unknown' as const })),
					Stream.retry(Schedule.spaced(RETRY)),
					whileVisible,
					Stream.drain,
					Stream.ensuring(Effect.sync(() => told.delete(id))),
					Stream.orDie
				);
			};
			const others: Followed['others'] = (id) =>
				Admin.relationsOf(resource.schema).length === 0
					? Stream.empty
					: Stream.tick(EACH_ROUND).pipe(
							Stream.drop(1),
							Stream.mapEffect(() => ReadRecord.invalidate({ id })),
							Stream.provideService(Query.Cache, cache),
							whileVisible,
							Stream.drain
						);
			const inLine = lineOf(
				Effect.forEach(changedBy(resource), (query) => query.invalidate(), { discard: true }).pipe(
					Effect.provideService(Query.Cache, cache)
				)
			);
			const opened = { cache, since: yield* Clock.currentTimeMillis };
			return Layer.mergeAll(
				Layer.succeed(Follow, { record: follow, others }),
				Layer.succeed(Holds, Effect.succeed({ source, whileSignedIn })),
				ReadPage.toLayer(({ listing, cursor }) => {
					const page = whileSignedIn(
						source.listAt && cursor !== null && typeof cursor !== 'string'
							? source.listAt(listing, cursor)
							: source.list(listing, cursor as string | null)
					).pipe(
						Effect.tap(({ entries }) => {
							const ignored = ignoredIn(listing.filters, entries);
							return ignored === undefined
								? Effect.void
								: Effect.die(new Error(`The source of ${name} ignores the filter ${ignored}`));
						})
					);
					const read = Effect.map(
						readTimed(page, ({ entries }) => timeOf(entries, latestFor(listing))),
						({ answer, time }) => ({ ...answer, places: source.listAt !== undefined, ...time })
					);
					const shown = Effect.provideService(
						ReadPage.peek({ listing, cursor }),
						Query.Cache,
						cache
					);
					return isLens(listing) ? heldStill(shown, read, opened) : read;
				}),
				CountRecords.toLayer((asked) => {
					const { filtered, except } = asked;
					const read = Effect.map(
						readTimed(
							whileSignedIn(source.total(except ? { ...filtered, except } : filtered)),
							() => timeOf([], latestFor(filtered))
						),
						({ answer, time }) => ({ count: answer, ...time })
					);
					const shown = Effect.provideService(CountRecords.peek(asked), Query.Cache, cache);
					return isLens(filtered) ? heldStill(shown, read, opened) : read;
				}),
				FindLastPage.toLayer(({ listing }) =>
					Effect.map(readTimed(whileSignedIn(source.lastPage(listing))), ({ answer, time }) => ({
						cursor: answer,
						...time
					}))
				),
				TallyRecords.toLayer(({ counted }) =>
					source.tally
						? Effect.map(readTimed(whileSignedIn(source.tally(counted))), ({ answer, time }) => ({
								...answer,
								counted,
								...time
							}))
						: Effect.die(new Error(`The source of ${name} has no tally`))
				),
				ReadRecord.toLayer(({ id }) =>
					Effect.flatMap(
						readTimed(read(id), (found) =>
							timeOf(Option.toArray(found).filter(({ removed }) => !removed))
						),
						({ answer, time }) =>
							Option.match(answer, {
								onNone: () =>
									time.behindSince === undefined
										? Effect.succeed(null)
										: Effect.fail({ _tag: 'TimedOut' as const }),
								onSome: (found) => Effect.succeed({ ...found, ...time })
							})
					)
				),
				ReadEarlier.toLayer(({ id, past }) =>
					Effect.map(whileSignedIn(source.get(id, past)), Option.getOrNull)
				),
				ReadAvailable.toLayer(() => whileSignedIn(source.available)),
				RunAction.toLayer(
					inLine(
						Effect.fn(function* ({
							action: name,
							record,
							picked,
							typed,
							attempt: earlier,
							newId: kept,
							form
						}) {
							const action = Admin.actionsOf(resource).find(
								({ actionName }) => actionName === name
							) as Admin.ActionOf<R>;
							const fresh = yield* newAttempt;
							const attempt = earlier ?? { ...fresh, newId: kept ?? fresh.newId };
							const input = Admin.inputOf<Admin.AnyAction>(action, {
								record: (record ?? picked ?? null) as never,
								typed,
								newId: attempt.newId,
								keyHash: yield* hashOf(action, attempt.key)
							});
							if (Result.isFailure(input))
								return Answer.Invalid({
									inputs: Admin.refusedInputs(action, input.failure, typed, record)
								});
							const send = untilThere(
								(values: typeof input.success, commandId) =>
									untilAnswered(source.run(action, values as never, { commandId })),
								(failure) =>
									failure._tag === 'Rejected'
										? Admin.sentAgainAfter(action, failure.rejection)
										: undefined
							);
							const sent = yield* Effect.result(
								whileSignedIn(send(input.success, attempt.commandId))
							);
							if (sent._tag === 'Success') {
								yield* changedHere(cache);
								const at = yield* Clock.currentTimeMillis;
								return Answer.Saved({
									reply: sent.success.reply as never,
									attempt,
									at,
									sent: typed
								});
							}
							if (sent.failure._tag === 'Rejected') {
								const { rejection } = sent.failure;
								const labels = yield* labelsOf(
									source as unknown as Admin.Source<Admin.AnyResource>,
									relations,
									record?.id ?? '',
									(Admin.currentAfter(action, rejection) ?? {}) as Values,
									form
								);
								return Answer.Refused({ rejection, labels });
							}
							if (sent.failure._tag !== 'Denied') return Answer.Unanswered({ attempt });
							yield* Effect.andThen(ReadAvailable.invalidate(), ReadPulse.invalidate()).pipe(
								Effect.provideService(Query.Cache, cache)
							);
							return Answer.Denied();
						})
					)
				)
			);
		})
	);

	return {
		Row: row,
		Found: found,
		ReadPage,
		CountRecords,
		FindLastPage,
		TallyRecords,
		ReadRecord,
		ReadEarlier,
		ReadAvailable,
		RunAction,
		Answer,
		Follow,
		Holds,
		layer
	};
};

type Queries<R extends Admin.AnyResource> = {
	readonly Source: ReturnType<typeof Admin.sourceServiceOf<R>>;
} & ReturnType<typeof buildQueries<R>>;

const built = memoize((resource: Admin.AnyResource) => {
	const Source = Admin.sourceServiceOf(resource);
	return onDemand(
		{ Source },
		once(() => buildQueries(resource, Source))
	);
});

export const queriesOf = <R extends Admin.AnyResource>(resource: R) =>
	built(resource) as unknown as Queries<R>;

type AnyQueries = Queries<Admin.AnyResource>;

const DRAWS = {
	ReadPage: 'list',
	CountRecords: 'nothing',
	FindLastPage: 'nothing',
	TallyRecords: 'record',
	ReadRecord: 'record',
	ReadEarlier: 'record',
	ReadAvailable: 'nothing',
	RunAction: 'record'
} as const satisfies Partial<Record<keyof AnyQueries, 'list' | 'nothing' | 'record'>>;
const ASKED = Struct.keys(DRAWS);

const isForRows = Schema.is(Schema.Struct({ counted: Schema.Struct({ each: Admin.ForEach }) }));

type Ask = (args: unknown) => Effect.Effect<unknown>;

type Load = (resource: Admin.AnyResource, place: 'list' | 'record') => Promise<void>;

const servicesFor = Effect.fnUntraced(function* (
	resource: Admin.AnyResource,
	load: Load,
	loadRows: () => Promise<void>
) {
	const scope = yield* Effect.scope;
	const context = yield* Effect.context<Layer.Services<AnyQueries['layer']>>();
	const queries = queriesOf(resource);
	const services = yield* Effect.cached(
		Effect.suspend(() => Layer.buildWithScope(queries.layer, scope)).pipe(
			Effect.provideContext(context)
		)
	);
	const looks = {
		nothing: Effect.void,
		rows: Effect.promise(loadRows),
		list: yield* Effect.cached(Effect.promise(() => load(resource, 'list'))),
		record: yield* Effect.cached(Effect.promise(() => load(resource, 'record')))
	};
	const ask =
		(name: (typeof ASKED)[number]): Ask =>
		(args) =>
			Effect.flatMap(services, (all) =>
				Context.get(all, queries[name] as unknown as Context.Key<never, Ask>)(args)
			).pipe(
				Effect.zipWith(looks[isForRows(args) ? 'rows' : DRAWS[name]], (answer) => answer, {
					concurrent: true
				})
			);
	const follow: AnyQueries['Follow']['Service'] = {
		record: (id) =>
			Stream.unwrap(Effect.map(services, (all) => Context.get(all, queries.Follow).record(id))),
		others: (id) =>
			Stream.unwrap(Effect.map(services, (all) => Context.get(all, queries.Follow).others(id)))
	};
	const holds: AnyQueries['Holds']['Service'] = Effect.flatMap(services, (all) =>
		Context.get(all, queries.Holds)
	);
	return [
		...ASKED.map((name) => [name, ask(name)] as const),
		['Follow', follow] as const,
		['Holds', holds] as const
	].map(([name, service]) => [`${resource.resourceName}/${name}`, service] as const);
});

export const servicesOf = (
	resources: readonly Admin.AnyResource[],
	load: Load,
	loadRows: () => Promise<void>
) =>
	Layer.effectContext(
		Effect.map(
			Effect.forEach(resources, (resource) => servicesFor(resource, load, loadRows)),
			(entries) =>
				Context.makeUnsafe<Layer.Success<AnyQueries['layer']>>(
					new Map<string, unknown>(entries.flat())
				)
		)
	);
