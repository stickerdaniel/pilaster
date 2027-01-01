import { makePlatform } from '@alchemy.run/domain/DurableObjects';
import { sagaEngine } from '@alchemy.run/domain/EffectCluster';
import { migrate, objectStorage, TABLE } from '@alchemy.run/effect-cluster/ObjectHost';
import { decodeRpcArgs, encodeRpcArgs } from 'alchemy/Rpc';
import { RuntimeContext } from 'alchemy/RuntimeContext';
import { makeInputGate } from 'alchemy/Workers/InputGate';
import {
	type Namespace,
	type ObjectImpl,
	ObjectState,
	type ObjectStorage
} from 'alchemy/Workers/ObjectHost';
import { storageCallbacks } from 'alchemy/Workers/StorageCallbacks';
import * as ClusterWorkflowEngine from 'effect/cluster/ClusterWorkflowEngine';
import * as MessageStorage from 'effect/cluster/MessageStorage';
import * as RunnerHealth from 'effect/cluster/RunnerHealth';
import * as Runners from 'effect/cluster/Runners';
import * as RunnerStorage from 'effect/cluster/RunnerStorage';
import * as Sharding from 'effect/cluster/Sharding';
import * as ShardingConfig from 'effect/cluster/ShardingConfig';
import * as SqlMessageStorage from 'effect/cluster/SqlMessageStorage';
import * as Cache from 'effect/Cache';
import * as Clock from 'effect/Clock';
import type * as Context from 'effect/Context';
import * as Digest from 'effect/crypto/Digest';
import * as SecureRandom from 'effect/crypto/SecureRandom';
import type * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';
import * as Fiber from 'effect/Fiber';
import * as Layer from 'effect/Layer';
import * as Schedule from 'effect/Schedule';
import * as Scope from 'effect/Scope';
import { SqlClient } from 'effect/sql/SqlClient';
import { WorkflowEngine } from 'effect/workflow';

export const newRuntime = () =>
	({
		Type: 'OneProcess',
		id: 'one-process',
		env: {},
		get: () => Effect.undefined
	}) as unknown as RuntimeContext['Service'];

type Method = (...args: readonly unknown[]) => Effect.Effect<unknown, unknown>;
const json = (value: unknown): unknown => JSON.parse(JSON.stringify(value ?? null));

export interface Seams {
	readonly host: string;
	readonly storageOf: (object: string, storage: ObjectStorage) => ObjectStorage;
	readonly hold: (object: string, method: string) => Effect.Effect<void>;
	readonly isOff: () => boolean;
}

const UNTOUCHED: Seams = {
	host: '',
	storageOf: (_, storage) => storage,
	hold: () => Effect.void,
	isOff: () => false
};

const layerPlatform = ({ host, storageOf, hold, isOff }: Seams) =>
	Layer.unwrap(
		Effect.gen(function* () {
			const sql = yield* SqlClient;
			const scope = yield* Scope.Scope;
			yield* migrate(sql);
			const base = yield* Effect.context<never>();
			const onlyBase = (): Context.Context<never> => base;
			const apart = <A, E>(effect: Effect.Effect<A, E>): Effect.Effect<A, E> =>
				effect.pipe(
					Effect.updateContext<never, never>(onlyBase),
					Effect.forkIn(scope),
					Effect.flatMap(Fiber.join)
				);
			const spaces = new Map<string, Namespace>();
			const runtime = newRuntime();
			const start = Effect.fn(function* (object: string, impl: ObjectImpl) {
				const gate = yield* makeInputGate;
				const plain = objectStorage(sql, object, gate);
				const storage = storageOf(object, plain);
				const callbacks = storageCallbacks(storage, {
					get: Effect.map(plain.get<number>('~alarm'), (at) => at ?? null),
					set: (at: number) => Effect.andThen(plain.put('~alarm', at), arm(at))
				});
				const arm = Effect.fn(function* (at: number) {
					const wait = Math.max(0, at - (yield* Clock.currentTimeMillis));
					yield* Effect.forkIn(Effect.delay(apart(Effect.suspend(() => ring(at))), wait), scope);
				});
				const ring = (due: number) =>
					Effect.andThen(
						hold(object, 'alarm'),
						gate.call(
							Effect.gen(function* () {
								if (isOff()) return yield* Effect.never;
								const at = yield* plain.get<number>('~alarm');
								if (at !== undefined && at <= due) yield* plain.delete('~alarm');
								yield* callbacks.fire;
							})
						)
					);
				const methods = (yield* impl.pipe(
					Effect.provideService(ObjectState, {
						storage,
						exclusive: (effect) => gate.exclusive(effect),
						waitUntil: (effect) => Effect.asVoid(Effect.forkIn(apart(effect as never), scope))
					} as ObjectState['Service']),
					Effect.provide(callbacks.callbacks),
					Effect.provideService(RuntimeContext, runtime),
					Effect.provideService(Scope.Scope, scope)
				)) as Readonly<Record<string, Method>>;
				const kept = yield* plain.get<number>('~alarm');
				if (kept !== undefined) yield* arm(kept);
				return { gate, methods, wake: ring(Number.POSITIVE_INFINITY) };
			});
			const declare = Effect.fn(function* (name: string, impl: ObjectImpl) {
				const running = yield* Cache.make({
					capacity: Infinity,
					lookup: (key: string) => start(`${name}/${key}`, impl)
				});
				const call = Effect.fn(function* (key: string, method: string, args: readonly unknown[]) {
					yield* hold(`${name}/${key}`, method);
					const { gate, methods } = yield* Cache.get(running, key);
					const run = methods[method];
					if (!run) return yield* Effect.die(`${name} has no ${method}`);
					return json(
						yield* gate.call(
							Effect.flatMap(Effect.orDie(decodeRpcArgs(encodeRpcArgs(args))), (sent) =>
								run(...sent)
							)
						)
					);
				});
				const space = {
					getByName: (key: string) =>
						new Proxy(
							{},
							{
								get:
									(_, method) =>
									(...args: readonly unknown[]) =>
										apart(call(key, String(method), args))
							}
						)
				} as Namespace;
				spaces.set(name, space);
				const asleep = yield* sql<{ readonly object: string }>`
				SELECT DISTINCT object FROM ${sql(TABLE)}
				WHERE starts_with(object, ${`${name}/`}) AND (key = '~alarm' OR starts_with(key, 'cb:'))`;
				for (const { object } of asleep) {
					const woken = Effect.flatMap(
						Cache.get(running, object.slice(name.length + 1)),
						({ wake }) => wake
					);
					yield* Effect.forkIn(Effect.delay(apart(woken), '100 millis'), scope);
				}
				return space;
			}, Effect.orDie);
			return makePlatform(
				{
					declare: ({ modelName }, cls, impl) => declare(`${host}${modelName}.${cls}`, impl),
					lookup: ({ modelName }, cls) => spaces.get(`${host}${modelName}.${cls}`),
					claimKey: Effect.succeed({}),
					begin: (runs) =>
						apart(runs).pipe(
							Effect.retry({ schedule: Schedule.spaced('1 second'), times: 60 }),
							Effect.ignore,
							Effect.forkIn(scope),
							Effect.asVoid
						)
				},
				{ retention: false }
			);
		})
	);

const silentOnceOff = (isOff: () => boolean) =>
	Layer.effect(
		MessageStorage.MessageStorage,
		Effect.map(MessageStorage.MessageStorage, (storage) =>
			MessageStorage.MessageStorage.of({
				...storage,
				unprocessedMessages: (shards) =>
					Effect.suspend(() => (isOff() ? Effect.never : storage.unprocessedMessages(shards)))
			})
		)
	);

const layerDurable = (isOff: () => boolean, goesOnFor: Duration.Input) =>
	ClusterWorkflowEngine.layer.pipe(
		Layer.provide(Sharding.layer),
		Layer.provide(Runners.layerNoop),
		Layer.provide(silentOnceOff(isOff)),
		Layer.provide(SqlMessageStorage.layer),
		Layer.provide([RunnerStorage.layerMemory, RunnerHealth.layerNoop]),
		Layer.provide(
			ShardingConfig.layer({
				entityMessagePollInterval: '200 millis',
				entityTerminationTimeout: goesOnFor
			})
		),
		Layer.provide(Digest.layerWebCrypto),
		Layer.orDie
	);

const processWith = <R>(
	seams: Partial<Seams>,
	engine: Layer.Layer<WorkflowEngine.WorkflowEngine, never, R>
) =>
	Layer.merge(
		layerPlatform({ ...UNTOUCHED, ...seams }),
		Layer.effect(
			WorkflowEngine.WorkflowEngine,
			Effect.map(WorkflowEngine.WorkflowEngine, sagaEngine)
		).pipe(Layer.provide(engine))
	).pipe(Layer.provideMerge(SecureRandom.layerWebCrypto));

export const oneProcessWith = (seams: Partial<Seams>) =>
	processWith(seams, WorkflowEngine.layerMemory);
export const durableProcessWith = (
	seams: Partial<Seams> & Pick<Seams, 'isOff'>,
	goesOnFor: Duration.Input = '15 seconds'
) => processWith(seams, layerDurable(seams.isOff, goesOnFor));

export const layerOneProcess = oneProcessWith({});
