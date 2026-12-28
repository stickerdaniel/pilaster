import { makePlatform } from '@alchemy.run/domain/DurableObjects';
import { sagaEngine } from '@alchemy.run/domain/EffectCluster';
import { migrate, objectStorage } from '@alchemy.run/effect-cluster/ObjectHost';
import { RuntimeContext } from 'alchemy/RuntimeContext';
import { makeInputGate } from 'alchemy/Workers/InputGate';
import { type Namespace, type ObjectImpl, ObjectState } from 'alchemy/Workers/ObjectHost';
import { storageCallbacks } from 'alchemy/Workers/StorageCallbacks';
import * as Cache from 'effect/Cache';
import * as Clock from 'effect/Clock';
import type * as Context from 'effect/Context';
import * as SecureRandom from 'effect/crypto/SecureRandom';
import * as Effect from 'effect/Effect';
import * as Fiber from 'effect/Fiber';
import * as Layer from 'effect/Layer';
import * as Scope from 'effect/Scope';
import { SqlClient } from 'effect/sql/SqlClient';
import { WorkflowEngine } from 'effect/workflow';

const RUNTIME = {
	Type: 'OneProcess',
	id: 'one-process',
	env: {},
	get: () => Effect.undefined
} as unknown as RuntimeContext['Service'];

type Method = (...args: readonly unknown[]) => Effect.Effect<unknown, unknown>;
const json = (value: unknown): unknown => JSON.parse(JSON.stringify(value ?? null));

const layerPlatform = Layer.unwrap(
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
		const start = Effect.fn(function* (object: string, impl: ObjectImpl) {
			const gate = yield* makeInputGate;
			const storage = objectStorage(sql, object, gate);
			const callbacks = storageCallbacks(storage, {
				get: Effect.map(storage.get<number>('~alarm'), (at) => at ?? null),
				set: Effect.fn(function* (at: number) {
					yield* storage.put('~alarm', at);
					const wait = Math.max(0, at - (yield* Clock.currentTimeMillis));
					yield* Effect.forkIn(Effect.delay(apart(Effect.suspend(() => ring(at))), wait), scope);
				})
			});
			const ring = (due: number) =>
				gate.call(
					Effect.gen(function* () {
						const at = yield* storage.get<number>('~alarm');
						if (at !== undefined && at <= due) yield* storage.delete('~alarm');
						yield* callbacks.fire;
					})
				);
			const methods = (yield* impl.pipe(
				Effect.provideService(ObjectState, {
					storage,
					exclusive: (effect) => gate.exclusive(effect),
					waitUntil: (effect) => Effect.asVoid(Effect.forkIn(apart(effect as never), scope))
				} as ObjectState['Service']),
				Effect.provide(callbacks.callbacks),
				Effect.provideService(RuntimeContext, RUNTIME),
				Effect.provideService(Scope.Scope, scope)
			)) as Readonly<Record<string, Method>>;
			return { gate, methods };
		});
		const declare = Effect.fn(function* (name: string, impl: ObjectImpl) {
			const running = yield* Cache.make({
				capacity: Infinity,
				lookup: (key: string) => start(`${name}/${key}`, impl)
			});
			const call = Effect.fn(function* (key: string, method: string, args: unknown) {
				const { gate, methods } = yield* Cache.get(running, key);
				const run = methods[method];
				if (!run) return yield* Effect.die(`${name} has no ${method}`);
				return json(
					yield* gate.call(Effect.suspend(() => run(...(json(args) as readonly unknown[]))))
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
			return space;
		});
		return makePlatform(
			{
				declare: ({ modelName }, cls, impl) => declare(`${modelName}.${cls}`, impl),
				lookup: ({ modelName }, cls) => spaces.get(`${modelName}.${cls}`),
				claimKey: Effect.succeed({})
			},
			{ retention: false }
		);
	})
);

const layerEngine = Layer.effect(
	WorkflowEngine.WorkflowEngine,
	Effect.map(WorkflowEngine.WorkflowEngine, sagaEngine)
).pipe(Layer.provide(WorkflowEngine.layerMemory));

export const layerOneProcess = Layer.merge(layerPlatform, layerEngine).pipe(
	Layer.provideMerge(SecureRandom.layerWebCrypto)
);
