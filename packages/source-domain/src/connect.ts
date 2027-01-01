import * as Domain from '@alchemy.run/domain';
import * as Cause from 'effect/Cause';
import * as Clock from 'effect/Clock';
import * as Context from 'effect/Context';
import * as SecureRandom from 'effect/crypto/SecureRandom';
import * as Deferred from 'effect/Deferred';
import * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Fiber from 'effect/Fiber';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import * as Ref from 'effect/Ref';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import * as SubscriptionRef from 'effect/SubscriptionRef';
import {
	Behind,
	CHECKED,
	isOwn,
	PanelSource,
	refuse,
	sourceServiceOf,
	startTagOf,
	type AnyResource,
	type Denied,
	type LensReads,
	type OwnLensIn,
	type Query,
	type Rejected,
	type RejectionsOf,
	type PanelSources,
	type RunSource,
	type Right,
	type SourceOf
} from '#repo/core/internal';
import { checkDeletions, checkLinks } from './deleting-parts.ts';
import { checkFileParts } from './file-parts.ts';
import { lostMistake } from './lost.ts';
import { lensSourceOf, sourceOf, type Fits, type MappingOf } from './source.ts';

interface Receipt {
	readonly stream: string;
	readonly version: number;
	readonly sig?: string;
}

interface Held extends Receipt {
	readonly at: number;
}

interface Guards {
	readonly rejects: readonly Schema.Constraint[];
	readonly middleware: readonly Right[];
}

type AskFailure<Q extends Domain.Query.Any> =
	| Denied<Q>
	| Rejected<RejectionsOf<Q>>
	| { readonly _tag: 'Unknown' }
	| { readonly _tag: 'TimedOut' };

export type AnyFailure =
	| { readonly _tag: 'Rejected'; readonly rejection: { readonly _tag: string } }
	| { readonly _tag: 'Denied'; readonly error?: unknown }
	| { readonly _tag: 'Unknown' | 'TimedOut' };

type Asked<Q extends Domain.Query.Any> = Effect.Effect<Domain.Query.ResultOf<Q>, AskFailure<Q>>;

type SendFailure<C extends Domain.Command.Any> =
	Denied<C> | Rejected<C['rejects'][number]['Type']> | { readonly _tag: 'Unknown' };

type Call = (input: unknown, options: object) => Effect.Effect<unknown, unknown>;
type Watch = (key: string) => Stream.Stream<Domain.Read.ViewSnapshot<unknown>, unknown>;

export interface Seen {
	readonly state: unknown;
	readonly receipt: Receipt | null;
}

const HELD_STREAMS = 32;
const HELD_FOR = Duration.toMillis('60 seconds');
const LATE_ANSWERS_WITHIN = '500 millis';

const isLate = Schema.is(Domain.ConsistencyTimeout);

const newest = <R extends Receipt>(held: readonly R[], receipts: readonly R[]) =>
	receipts
		.reduce(
			(kept, receipt) =>
				kept.some(({ stream, version }) => stream === receipt.stream && version >= receipt.version)
					? kept
					: [...kept.filter(({ stream }) => stream !== receipt.stream), receipt],
			held
		)
		.slice(-Math.max(HELD_STREAMS, receipts.length));

const failureOf = ({ rejects, middleware }: Guards, cause: Cause.Cause<unknown>) => {
	const error = Cause.hasDies(cause)
		? undefined
		: Option.getOrUndefined(Cause.findErrorOption(cause));
	if (rejects.some((rejection) => Schema.is(rejection)(error)))
		return { _tag: 'Rejected', rejection: error };
	const refusing = middleware.filter((guard) => Schema.is(guard.error)(error));
	if (refusing.length > 0) return { _tag: 'Denied', rights: refusing.map(({ key }) => key), error };
	return { _tag: isLate(error) ? 'TimedOut' : 'Unknown' };
};

const named = <A, E, R>(call: Effect.Effect<A, E, R>, guards: Guards) =>
	Effect.catchCause(call, (cause) =>
		Cause.hasFails(cause) || Cause.hasDies(cause)
			? Effect.fail(failureOf(guards, cause))
			: Effect.failCause(cause as Cause.Cause<never>)
	);

const open = <A extends Domain.Api.Any>(api: A) =>
	Effect.gen(function* () {
		const client = (yield* api.Client) as Readonly<Record<string, Call & { watch: Watch }>>;
		const scope = yield* Effect.scope;
		const held = yield* Ref.make<readonly Held[]>([]);
		const late = new WeakSet<Held>();
		const made = yield* Ref.make<readonly Receipt[]>([]);
		const sending = yield* SubscriptionRef.make(0);
		let shared = { form: '', answers: new Map<string, Deferred.Deferred<unknown, unknown>>() };
		const callOf = (name: string) =>
			client[name] ??
			refuse(
				`${api.apiName} does not serve ${name}. Add it to the model of ${api.apiName}, and to the names that this Api serves if it lists them.`
			);

		const recordedBy = ({ events }: Domain.Command.Any, commits: readonly Receipt[]) =>
			api.model.aggregates
				.filter(({ definition }) => definition.events.some((event) => events.includes(event)))
				.flatMap(({ aggregateName }) => {
					const its = commits.filter(({ stream }) => stream.startsWith(`${aggregateName}/`));
					return its.length === 1 ? its : [];
				});

		const ask = <Q extends Domain.Query.Any>(
			query: Q,
			input: Domain.Query.InputOf<Q>,
			atLeast: readonly Receipt[] = []
		) => {
			const { rejects = [], waitsFor = [] } = query.definition;
			const call = callOf(query.queryName);
			const after = (own: readonly Held[]) =>
				call(input, { atLeast: newest<Receipt>(own, atLeast) });
			const read: Effect.Effect<unknown, unknown> = Effect.gen(function* () {
				const now = yield* Clock.currentTimeMillis;
				const own = (yield* Ref.get(held)).filter(({ at }) => now - at < HELD_FOR);
				const behind = yield* Behind;
				const awaited = behind ? own.filter((receipt) => !late.has(receipt)) : own;
				const [oldest] = own.filter((receipt) => late.has(receipt)).map(({ at }) => at);
				const answer = Effect.catchIf(after(awaited), isLate, (error) => {
					for (const receipt of awaited) late.add(receipt);
					return behind && awaited.length > 0 ? read : Effect.fail(error);
				});
				if (!behind || oldest === undefined) return yield* answer;
				const whole = yield* Effect.forkScoped(Effect.exit(after(own)));
				const known = yield* answer;
				const found = yield* Fiber.join(whole).pipe(
					Effect.timeoutOption(LATE_ANSWERS_WITHIN),
					Effect.provideService(Clock.Clock, Clock.Clock.defaultValue())
				);
				if (Option.isSome(found) && Exit.isSuccess(found.value)) return found.value.value;
				behind(oldest);
				return known;
			}).pipe(Effect.scoped);
			return named(waitsFor.length === 0 ? call(input, {}) : read, {
				rejects,
				middleware: query.middleware
			}) as Asked<Q>;
		};

		const askOnce = <Q extends Domain.Query.Any>(
			form: string,
			query: Q,
			input: Domain.Query.InputOf<Q>
		): Asked<Q> =>
			Effect.uninterruptibleMask((restore) => {
				if (shared.form !== form) shared = { form, answers: new Map() };
				const { answers } = shared;
				const question = `${query.queryName} ${JSON.stringify(input)}`;
				const earlier = answers.get(question);
				if (earlier) return restore(Deferred.await(earlier));
				const answer = Deferred.makeUnsafe<unknown, unknown>();
				answers.set(question, answer);
				return ask(query, input).pipe(
					Effect.onError(() => Effect.sync(() => answers.delete(question))),
					Deferred.into(answer),
					Effect.forkIn(scope),
					Effect.andThen(restore(Deferred.await(answer)))
				);
			}) as Asked<Q>;

		const send = <C extends Domain.Command.Any>(
			command: C,
			input: Omit<C['Type'], '_tag'>,
			commandId: string
		) =>
			callOf(command.tag)(input, { commandId }).pipe(
				Effect.map(
					(receipt) => receipt as { readonly reply: unknown; readonly commits: readonly Receipt[] }
				),
				Effect.tap(({ commits }) =>
					Effect.flatMap(Clock.currentTimeMillis, (at) =>
						Ref.update(held, (own) =>
							newest(
								own,
								commits.map((commit) => ({ ...commit, at }))
							)
						)
					)
				),
				Effect.tap(({ commits }) =>
					Ref.update(made, (own) => newest(own, recordedBy(command, commits)))
				),
				Effect.map(({ reply }) => reply),
				(sent) =>
					Effect.acquireUseRelease(
						SubscriptionRef.update(sending, (count) => count + 1),
						() => named(sent, command),
						() => SubscriptionRef.update(sending, (count) => count - 1)
					)
			) as Effect.Effect<
				C['reply'] extends Schema.Constraint ? C['reply']['Type'] : void,
				SendFailure<C>
			>;

		const watch = (view: Domain.View.Any, key: string) => {
			const { rejects = [], middleware = [] } = view.definition;
			return Stream.catchCause(
				Stream.map(callOf(view.viewName).watch(key), ({ state, position }): Seen => ({
					state,
					receipt: position && { stream: position.stream, version: position.seq }
				})),
				(cause) => Stream.fromEffect(named(Effect.failCause(cause), { rejects, middleware }))
			) as Stream.Stream<Seen, AnyFailure>;
		};

		const isOwn = ({ receipt }: Seen) =>
			SubscriptionRef.changes(sending).pipe(
				Stream.filter((count) => count === 0),
				Stream.runHead,
				Effect.andThen(Ref.get(made)),
				Effect.map((own) =>
					own.some(
						({ stream, version }) => stream === receipt?.stream && version === receipt.version
					)
				)
			);

		const afterOwn = <A, E>(read: Effect.Effect<A, E>): Effect.Effect<A, E> =>
			Effect.gen(function* () {
				const before = yield* Ref.get(held);
				const answer = yield* read;
				return (yield* Ref.get(held)) === before ? answer : yield* afterOwn(read);
			});

		return { ask, askOnce, send, watch, isOwn, afterOwn };
	});

export type Connection = Effect.Success<ReturnType<typeof open>>;

const checkServed = (
	{ apiName, serves }: Domain.Api.Any,
	{
		reads,
		exports
	}: {
		readonly reads: AnyResource['reads'] | LensReads;
		readonly exports?: AnyResource['exports'];
	},
	secret?: Query
) => {
	const served: readonly unknown[] = serves;
	const unserved = Object.values<Query | undefined>({
		...reads,
		exports: exports?.query,
		secret
	}).flatMap((query) => (query && !served.includes(query) ? [query] : []));
	if (unserved.length > 0)
		refuse(unserved.map(({ queryName }) => `${apiName} does not serve ${queryName}`).join('\n'));
};

const servedIn = ({ serves }: Domain.Api.Any, name: string) =>
	serves.find(
		(served) => ('tag' in served ? served.tag : 'queryName' in served && served.queryName) === name
	);

type Importing = NonNullable<PanelSources['imports']>;
type Pulsing = NonNullable<PanelSources['pulse']>;
type Searching = NonNullable<PanelSources['search']>;
type Remembering = NonNullable<PanelSources['linkPast']>;
type Exporting = NonNullable<PanelSources['exported']>;

const panelSourceOf =
	(api: Domain.Api.Any, resources: readonly AnyResource[]) =>
	({ ask, send }: Connection): typeof PanelSource.Service => {
		const [answer, result, pulse, search, check, left, past] = [
			'PilasterRunAnswer',
			'PilasterResult',
			'PilasterPulse',
			'PilasterSearch',
			'PilasterImportCheck',
			'PilasterImportLeft',
			'PilasterLinkPast'
		].map((name) => servedIn(api, name) as Domain.Query.Any | undefined);
		const [cancel, arrange, share, mark, give] = [
			'PilasterCancelRun',
			'PilasterArrange',
			'PilasterShareViews',
			'PilasterMarkNotices',
			'PilasterImportRows'
		].map((name) => servedIn(api, name) as Domain.Command.Any | undefined);
		const imports: Importing | undefined = check &&
			left &&
			give && {
				check: (of, rows) => ask(check, { of, rows }) as ReturnType<Importing['check']>,
				start: (command, start) =>
					servedIn(api, command.tag)
						? send(command as unknown as Domain.Command.Any, start as never, `start/${start.id}`)
						: refuse(`${api.apiName} does not serve ${command.tag}`),
				give: (id, part, rows) => send(give, { id, part, rows }, `rows/${id}/${part}`),
				left: (id, after) => ask(left, { id, after }) as ReturnType<Importing['left']>
			};
		const runs: RunSource | undefined = answer &&
			result &&
			cancel && {
				start: ({ command }, { id, chosen, input }) => {
					const start = startTagOf(command);
					const found = servedIn(api, start) as Domain.Command.Any | undefined;
					return found
						? send(found, { id, chosen, ...input }, id)
						: refuse(`${api.apiName} does not serve ${start}`);
				},
				answer: (id) => ask(answer, { id }) as ReturnType<RunSource['answer']>,
				cancel: (id) => send(cancel, { id }, SecureRandom.uuidV4Unsafe()),
				result: (id) => ask(result, { id }) as ReturnType<RunSource['result']>
			};
		return {
			...(runs && { runs }),
			...(imports && { imports }),
			...(arrange && {
				arrange: (id, changes, commandId) => send(arrange, { id, changes }, commandId)
			}),
			...(share && {
				share: (change, commandId) => send(share, { change }, commandId)
			}),
			...(mark && {
				mark: (id, as, keys, commandId) => send(mark, { id, as, keys }, commandId)
			}),
			...(search && {
				search: {
					resources: resources.map(({ resourceName }) => resourceName),
					find: (asked) => ask(search, asked) as ReturnType<Searching['find']>
				}
			}),
			...(resources.some((resource) => resource.exports) && {
				exported: ({ query }, asked) =>
					ask(query as unknown as Domain.Query.Any, asked) as ReturnType<Exporting>
			}),
			...(past && { linkPast: (asked) => ask(past, asked) as ReturnType<Remembering> }),
			...(pulse && {
				pulse: (held) => ask(pulse, held) as ReturnType<Pulsing>,
				counted: resources.map(({ resourceName }) => resourceName)
			})
		};
	};

const MEMBERS = [
	['aggregates', 'aggregateName', 'PilasterRun'],
	['policies', 'policyName', 'PilasterRunBegins'],
	['sagas', 'sagaName', 'PilasterRunWork'],
	['rewrites', 'rewriteName', 'PilasterForgetRun'],
	['queries', 'queryName', 'PilasterRunAnswer'],
	['queries', 'queryName', 'PilasterResult'],
	['aggregates', 'aggregateName', 'PilasterImports'],
	['aggregates', 'aggregateName', 'PilasterImportPart'],
	['decisions', 'decisionName', 'PilasterImportRows'],
	['rewrites', 'rewriteName', 'PilasterEmptyPart'],
	['queries', 'queryName', 'PilasterImportCheck'],
	['queries', 'queryName', 'PilasterImportLeft'],
	['aggregates', 'aggregateName', 'PilasterDesk'],
	['compactions', 'compactionName', 'PilasterKeepDesk'],
	['policies', 'policyName', 'PilasterTidyDesk'],
	['rewrites', 'rewriteName', 'PilasterForgetDesk'],
	['aggregates', 'aggregateName', 'PilasterNoticeMarks'],
	['compactions', 'compactionName', 'PilasterKeepNoticeMarks'],
	['rewrites', 'rewriteName', 'PilasterForgetNoticeMarks'],
	['aggregates', 'aggregateName', 'PilasterTeam'],
	['decisions', 'decisionName', 'PilasterShareViews'],
	['compactions', 'compactionName', 'PilasterKeepTeam'],
	['policies', 'policyName', 'PilasterTidyTeam'],
	['queries', 'queryName', 'PilasterPulse'],
	['queries', 'queryName', 'PilasterSearch'],
	['queries', 'queryName', 'PilasterLinkPast'],
	['sagas', 'sagaName', 'PilasterOldNotices']
] as const;

const checkOwnParts = ({ apiName, model }: Domain.Api.Any) => {
	const { sagas = [] } = model as { readonly sagas?: readonly Domain.Saga.Any[] };
	const members = { ...model.definitions, sagas } as unknown as Readonly<
		Record<string, readonly object[]>
	>;
	const start = model.decisions.find(({ command }) => 'startsRun' in command);
	const lost = MEMBERS.flatMap(([part, key, name]) =>
		members[part]?.some((member) => (member as Readonly<Record<string, unknown>>)[key] === name)
			? []
			: [[part, name] as const]
	);
	if (lost.length === 0 || (!start && lost.length === MEMBERS.length)) return;
	const its = `the model of ${apiName}`;
	refuse(
		lostMistake(
			start
				? `${start.decisionName} starts a run in the background, and ${its}`
				: `T${its.slice(1)}`,
			lost
		)
	);
};

export interface ConnectionTo<Name extends string> {
	readonly '~source-domain/Connection': Name;
}

interface Mapped<R extends AnyResource> {
	readonly mapping: MappingOf<R>;
}

type Bound = AnyResource & { readonly mapping: unknown };

type FitsEach<A extends Domain.Api.Any, Rs extends readonly AnyResource[]> = {
	readonly [I in keyof Rs]: Rs[I] & Fits<A, Rs[I]>;
};

type MappingFor<R extends AnyResource> = R extends Bound
	? readonly [mapping?: MappingOf<R>]
	: readonly [mapping: MappingOf<R>];

export const connect = <A extends Domain.Api.Any>(api: A) => {
	if (CHECKED) checkOwnParts(api);
	checkDeletions(api);
	checkLinks(api);
	checkFileParts(api);
	const Connected = Context.Service<ConnectionTo<A['apiName']>, Connection>()(
		`source-domain/${api.apiName}`
	);
	const layer = Layer.effect(Connected, open(api)) as Layer.Layer<
		ConnectionTo<A['apiName']>,
		never,
		A['Client']['Identifier']
	>;
	const read = <R extends AnyResource>(resource: R, mapping: MappingOf<R>) => {
		if (CHECKED) checkServed(api, resource, mapping.secret);
		return Effect.map(Connected, (connection) => sourceOf<R>(connection, resource, mapping));
	};
	const lensesOf = <R extends AnyResource>({ lenses }: R) =>
		lenses
			.filter(isOwn)
			.reduce<Layer.Layer<never, never, ConnectionTo<A['apiName']>>>((all, { Source, reads }) => {
				if (CHECKED) checkServed(api, { reads });
				const source = Effect.map(Connected, (connection) => lensSourceOf(connection, reads));
				return Layer.merge(all, Layer.effect(Source, source)) as never;
			}, Layer.empty) as unknown as Layer.Layer<
			SourceOf<OwnLensIn<R>>,
			never,
			ConnectionTo<A['apiName']>
		>;
	return {
		layer,
		lenses: <R extends AnyResource>(resource: R) => lensesOf(resource).pipe(Layer.provide(layer)),
		ask: <Q extends Extract<A['serves'][number], Domain.Query.Any>>(
			query: Q,
			input: Domain.Query.InputOf<Q>
		) => Effect.flatMap(Connected, ({ ask }) => ask(query, input)),
		source: <R extends AnyResource>(resource: R & Fits<A, R>, ...[mapping]: MappingFor<R>) =>
			read<R>(resource, (mapping ?? (resource as unknown as Mapped<R>).mapping) as MappingOf<R>),
		sources: <const Rs extends readonly [Bound, ...Bound[]]>(...resources: Rs & FitsEach<A, Rs>) =>
			(resources as unknown as ReadonlyArray<AnyResource & Mapped<AnyResource>>)
				.flatMap((resource) => [
					Layer.effect(sourceServiceOf<AnyResource>(resource), read(resource, resource.mapping)),
					lensesOf(resource)
				])
				.reduce<Layer.Layer<never, never, never>>(
					(all, one) => Layer.merge(all, one) as never,
					Layer.effect(PanelSource, Effect.map(Connected, panelSourceOf(api, resources))) as never
				)
				.pipe(Layer.provide(layer)) as Layer.Layer<
				SourceOf<Rs[number]['resourceName'] | OwnLensIn<Rs[number]>> | PanelSource,
				never,
				A['Client']['Identifier']
			>
	};
};
