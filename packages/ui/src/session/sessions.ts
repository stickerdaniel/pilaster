import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Fiber from 'effect/Fiber';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import * as KeyValueStore from 'effect/persistence/KeyValueStore';
import * as Schema from 'effect/Schema';
import * as Semaphore from 'effect/Semaphore';
import * as Stream from 'effect/Stream';
import * as SubscriptionRef from 'effect/SubscriptionRef';
import { Query, QueryPersistence, Router } from 'effect/ui';

const STORED = 'session';
const KEPT = 'signed-in/';
const LEAVING = '/sign-out';

const Session = Schema.Struct({ person: Schema.String, token: Schema.String });
type Session = typeof Session.Type;

const codec = Schema.fromJsonString(Session);

const Text = Schema.Struct({ title: Schema.String, text: Schema.String });

export const SignInTexts = Schema.Struct({ first: Text, ended: Text });
export type SignInTexts = typeof SignInTexts.Type;

const USUAL_TEXTS: SignInTexts = {
	first: { title: 'Sign in', text: 'Sign in to open the admin.' },
	ended: {
		title: 'Your session has ended',
		text: 'Sign in again to go on where you left off. If somebody else signs in, what you typed is discarded.'
	}
};

interface SessionState {
	readonly session: Session | null;
	readonly ended: boolean;
	readonly turn: number;
}

export class Sessions extends Context.Service<
	Sessions,
	{
		readonly state: SubscriptionRef.SubscriptionRef<SessionState>;
		readonly isEnded: (failure: unknown) => boolean;
		readonly signIn: (session: Session) => Effect.Effect<void>;
		readonly signOut: (person: string) => Effect.Effect<void>;
		readonly texts: SignInTexts;
	}
>()('ui/Sessions') {
	static readonly layer = (options: {
		readonly ended: Schema.Constraint;
		readonly home: string;
		readonly texts?: Partial<SignInTexts>;
	}) =>
		Layer.effect(
			Sessions,
			Effect.gen(function* () {
				const scope = yield* Effect.scope;
				const router = yield* Router.Router;
				const store = yield* KeyValueStore.KeyValueStore;
				const stored = yield* Effect.orElseSucceed(store.get(STORED), () => undefined);
				const state = yield* SubscriptionRef.make<SessionState>({
					session: Option.getOrNull(Schema.decodeUnknownOption(codec)(stored)),
					ended: false,
					turn: 0
				});
				const become = (session: Session | null) =>
					SubscriptionRef.update(state, ({ turn }) => ({ session, ended: false, turn: turn + 1 }));
				const isEnded = Schema.is(
					Schema.TaggedStruct('Denied', { error: Schema.toType(options.ended) })
				);
				const pathNow = () => router.location().url.split('?')[0] ?? options.home;
				const moveTo = (index: number) =>
					Effect.andThen(
						router.retry({ _tag: 'Go', index }),
						router.changes.pipe(
							Stream.filter((location) => location.index === index),
							Stream.runHead
						)
					);
				const forgetEntries = Effect.gen(function* () {
					if (pathNow() !== LEAVING) yield* router.navigate(LEAVING);
					const { index: last } = router.location();
					for (let index = 0; index < last; index += 1) {
						yield* moveTo(index);
						const path = pathNow();
						yield* router.navigate(LEAVING, { replace: true });
						yield* router.navigate(path, { replace: true });
					}
					yield* moveTo(last);
					yield* router.navigate(options.home, { replace: true });
				});
				const leave = Effect.gen(function* () {
					yield* Effect.ignore(store.remove(STORED));
					yield* become(null);
					yield* Effect.repeat(Effect.yieldNow, { while: router.blocked });
					yield* forgetEntries;
				});
				const enter = Effect.fn(function* (session: Session) {
					const { session: before } = yield* SubscriptionRef.get(state);
					if (before && before.person !== session.person) yield* leave;
					yield* Effect.ignore(store.set(STORED, Schema.encodeSync(codec)(session)));
					yield* become(session);
				});
				const oneAtATime = yield* Semaphore.make(1);
				const toTheEnd = (step: Effect.Effect<void>) =>
					Effect.flatMap(Effect.forkIn(oneAtATime.withPermits(1)(step), scope), Fiber.join);
				return {
					state,
					isEnded,
					texts: { ...USUAL_TEXTS, ...options.texts },
					signIn: (session) => toTheEnd(enter(session)),
					signOut: (person) =>
						toTheEnd(
							Effect.flatMap(SubscriptionRef.get(state), ({ session }) =>
								session?.person === person ? leave : Effect.void
							)
						)
				};
			})
		);
}

const keptFor = (person: string) =>
	Layer.effect(
		KeyValueStore.KeyValueStore,
		Effect.gen(function* () {
			const store = yield* KeyValueStore.KeyValueStore;
			const { state } = yield* Sessions;
			const own = `${KEPT}${encodeURIComponent(person)}/`;
			const keys = yield* Effect.orElseSucceed(store.keys, () => []);
			const foreign = keys.filter((key) => key.startsWith(KEPT) && !key.startsWith(own));
			yield* Effect.ignore(Effect.forEach(foreign, store.remove));
			yield* Effect.addFinalizer(() =>
				Effect.flatMap(SubscriptionRef.get(state), ({ session }) =>
					session?.person === person ? Effect.void : Effect.ignore(store.clearPrefix(own))
				)
			);
			return KeyValueStore.prefix(store, own);
		})
	);

export class Caller extends Context.Service<
	Caller,
	{
		readonly token: Effect.Effect<string>;
		readonly whileSignedIn: <A, E, R>(call: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
		readonly followSignedIn: <A, E, R>(changes: Stream.Stream<A, E, R>) => Stream.Stream<A, E, R>;
	}
>()('ui/Caller') {
	static readonly layer = (person: string) => {
		const caller = Layer.effect(
			Caller,
			Effect.map(Sessions, ({ state, isEnded }) => {
				const signedIn = SubscriptionRef.changes(state).pipe(
					Stream.filter(({ session, ended }) => session?.person === person && !ended),
					Stream.runHead,
					Effect.map(Option.getOrThrow)
				);
				const end = (used: number) =>
					SubscriptionRef.update(state, (now) =>
						now.turn === used ? { ...now, ended: true } : now
					);
				const endWith = (turn: number) => (failure: unknown) =>
					isEnded(failure) ? end(turn) : Effect.void;
				const followSignedIn = <A, E, R>(changes: Stream.Stream<A, E, R>): Stream.Stream<A, E, R> =>
					Stream.unwrap(
						Effect.map(signedIn, ({ turn }) => Stream.tapError(changes, endWith(turn)))
					).pipe(
						Stream.catch((failure) =>
							isEnded(failure) ? followSignedIn(changes) : Stream.fail(failure)
						)
					);
				return {
					followSignedIn,
					token: Effect.flatMap(SubscriptionRef.get(state), ({ session }) =>
						session?.person === person ? Effect.succeed(session.token) : Effect.never
					),
					whileSignedIn: (call) =>
						signedIn.pipe(
							Effect.flatMap(({ turn }) => Effect.tapError(call, endWith(turn))),
							Effect.retry({ while: isEnded })
						)
				};
			})
		);
		const cache = Query.layer().pipe(
			Layer.provide(QueryPersistence.layerKvs({ prefix: 'counts', maxAge: '30 days' })),
			Layer.provide(keptFor(person))
		);
		return Layer.merge(caller, cache);
	};
}
