import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Fiber from 'effect/Fiber';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import * as KeyValueStore from 'effect/persistence/KeyValueStore';
import * as Schedule from 'effect/Schedule';
import * as Schema from 'effect/Schema';
import * as Semaphore from 'effect/Semaphore';
import * as Stream from 'effect/Stream';
import * as Struct from 'effect/Struct';
import * as SubscriptionRef from 'effect/SubscriptionRef';
import { Query, QueryPersistence, Router } from 'effect/ui';
import type { LogoSource } from '../logo.ts';
import { under } from '../under.ts';
import { layerWithoutNarrowedCounts } from './kept-counts.ts';
import { idIn, peopleOf, type PersonId, type PersonKey, type Someone } from './person.ts';

const STORED = 'session';
const KEPT = 'signed-in/';
export const keptUntilSignOut = (person: PersonId) => `${KEPT}${encodeURIComponent(person)}/`;
const LEAVING = '/sign-out';

const Stored = Schema.fromJsonString(
	Schema.Struct({
		person: Schema.StructWithRest(Schema.Struct({ id: Schema.String }), [
			Schema.Record(Schema.String, Schema.Unknown)
		]),
		token: Schema.String
	})
);

export interface Session {
	readonly person: Someone;
	readonly token: string;
}

interface Known {
	readonly person: string;
	readonly id: PersonId;
	readonly token: string;
}

const Text = Schema.Struct({ title: Schema.String, text: Schema.optionalKey(Schema.String) });

export const SignInTexts = Schema.Struct({ first: Text, ended: Text });
export type SignInTexts = typeof SignInTexts.Type;

const textsOf = ({
	title,
	logo,
	texts
}: Pick<SessionOptions, 'title' | 'logo' | 'texts'>): SignInTexts => ({
	first: {
		...(logo === undefined
			? { title: `Sign in to ${title}` }
			: { title: 'Sign in', text: 'Sign in to open the admin.' }),
		...texts?.first
	},
	ended: {
		title: 'Your session has ended',
		text: 'Sign in again to go on where you left off. If somebody else signs in, what you typed will be discarded.',
		...texts?.ended
	}
});

interface SessionState {
	readonly session: Known | null;
	readonly ended: boolean;
	readonly turn: number;
}

export interface SessionOptions {
	readonly person: PersonKey<Someone>;
	readonly ended: Schema.Constraint;
	readonly home: string;
	readonly title: string;
	readonly logo?: LogoSource | undefined;
	readonly texts?: Partial<SignInTexts>;
	readonly signOut?: (token: string) => Effect.Effect<unknown, unknown>;
}

export class Sessions extends Context.Service<
	Sessions,
	{
		readonly state: SubscriptionRef.SubscriptionRef<SessionState>;
		readonly isEnded: (failure: unknown) => boolean;
		readonly signIn: (session: Session) => Effect.Effect<void>;
		readonly signOut: (person: PersonId) => Effect.Effect<void>;
		readonly learn: (before: Known, told: unknown) => Effect.Effect<void>;
		readonly followStore: Effect.Effect<void>;
		readonly isStored: Effect.Effect<boolean>;
		readonly texts: SignInTexts;
		readonly logo: LogoSource | undefined;
	}
>()('ui/Sessions') {
	static readonly layer = (options: SessionOptions) =>
		Layer.effect(
			Sessions,
			Effect.gen(function* () {
				const { signOut } = options;
				const scope = yield* Effect.scope;
				const router = yield* Router.Router;
				const store = yield* KeyValueStore.KeyValueStore;
				let known = yield* Effect.orElseSucceed(store.get(STORED), () => undefined);
				const { textOf, textFrom } = peopleOf(options.person);
				const knownAs = (person: string, token: string): Known => ({
					person,
					id: idIn(person),
					token
				});
				const stored = () => Option.getOrNull(Schema.decodeUnknownOption(Stored)(known));
				const knownSession = () => {
					const found = stored();
					const text = found && Option.getOrNull(textFrom(found.person));
					return found && text !== null ? knownAs(text, found.token) : null;
				};
				const isOfAnotherRelease = ({ id, token }: Known) => {
					const found = stored();
					return (
						found?.token === token &&
						found.person.id === id &&
						Option.isNone(textFrom(found.person))
					);
				};
				const fieldsOfAnotherRelease = ({ token }: Known) => {
					const found = stored();
					if (found?.token !== token) return {};
					const own = Option.getOrNull(textFrom(found.person));
					return own === null ? {} : Struct.omit(found.person, Object.keys(JSON.parse(own)));
				};
				const keep = (session: Known | null) => {
					const text =
						session &&
						JSON.stringify({
							person: { ...fieldsOfAnotherRelease(session), ...JSON.parse(session.person) },
							token: session.token
						});
					const kept = text === null ? store.remove(STORED) : store.set(STORED, text);
					return Effect.ignore(
						Effect.tap(kept, () => Effect.sync(() => (known = text ?? undefined)))
					);
				};
				const state = yield* SubscriptionRef.make<SessionState>({
					session: knownSession(),
					ended: false,
					turn: 0
				});
				const become = (session: Known | null) =>
					SubscriptionRef.update(state, (now) =>
						!now.ended &&
						session &&
						now.session?.id === session.id &&
						now.session.token === session.token
							? { ...now, session }
							: { session, ended: false, turn: now.turn + 1 }
					);
				const isEnded = Schema.is(
					Schema.TaggedStruct('Denied', { error: Schema.toType(options.ended) })
				);
				const goHome = router.navigate(options.home, { replace: true });
				const isLeaving = () => router.location().url === under(options.home, LEAVING);
				const close = Effect.gen(function* () {
					yield* become(null);
					yield* Effect.repeat(Effect.yieldNow, { while: router.blocked }).pipe(
						Effect.timeoutOption('1 second')
					);
					yield* goHome;
				});
				const leave = Effect.andThen(keep(null), close);
				const endOnServer = ({ token }: Known) =>
					signOut
						? Effect.suspend(() => signOut(token)).pipe(
								Effect.retry({ times: 2, schedule: Schedule.spaced('1 second') }),
								Effect.catchCause((cause) =>
									Effect.logWarning('The server did not end the session', cause)
								),
								Effect.forkIn(scope)
							)
						: Effect.void;
				const follow = Effect.gen(function* () {
					const text = yield* store.get(STORED);
					if (text === known) return;
					known = text;
					const { session: before } = yield* SubscriptionRef.get(state);
					if (before && isOfAnotherRelease(before)) return;
					const next = knownSession();
					if (before && before.id !== next?.id) yield* close;
					if (next) yield* become(next);
				}).pipe(Effect.ignore);
				const enter = Effect.fn(function* (session: Known) {
					const { session: before } = yield* SubscriptionRef.get(state);
					if (before && before.id !== session.id) yield* leave;
					if (isLeaving()) yield* goHome;
					yield* keep(session);
					yield* become(session);
				});
				if (isLeaving() && knownSession() === null) yield* goHome;
				const oneAtATime = yield* Semaphore.make(1);
				const toTheEnd = (step: Effect.Effect<void>) =>
					Effect.flatMap(Effect.forkIn(oneAtATime.withPermits(1)(step), scope), Fiber.join);
				return {
					state,
					isEnded,
					texts: textsOf(options),
					logo: options.logo,
					signIn: ({ person, token }) =>
						Effect.flatMap(
							Effect.sync(() => knownAs(textOf(person), token)),
							(session) => toTheEnd(enter(session))
						),
					learn: (before, told) =>
						Option.match(textFrom(told), {
							onNone: () => Effect.void,
							onSome: (person) =>
								person === before.person && !isOfAnotherRelease(before)
									? Effect.void
									: toTheEnd(
											Effect.gen(function* () {
												yield* follow;
												const { session, ended } = yield* SubscriptionRef.get(state);
												if (session === before && !ended)
													yield* enter(knownAs(person, before.token));
											})
										)
						}),
					signOut: (person) =>
						toTheEnd(
							Effect.gen(function* () {
								yield* follow;
								const { session } = yield* SubscriptionRef.get(state);
								if (session?.id !== person) return;
								yield* endOnServer(session);
								yield* leave;
							})
						),
					followStore: toTheEnd(follow),
					isStored: store.get(STORED).pipe(
						Effect.map((stored) => stored === known),
						Effect.orElseSucceed(() => true)
					)
				};
			})
		);
}

const keptFor = (person: PersonId) =>
	Layer.effect(
		KeyValueStore.KeyValueStore,
		Effect.gen(function* () {
			const store = yield* KeyValueStore.KeyValueStore;
			const { state } = yield* Sessions;
			const own = keptUntilSignOut(person);
			const keys = yield* Effect.orElseSucceed(store.keys, () => []);
			const foreign = keys.filter((key) => key.startsWith(KEPT) && !key.startsWith(own));
			yield* Effect.ignore(Effect.forEach(foreign, store.remove));
			yield* Effect.addFinalizer(() =>
				Effect.flatMap(SubscriptionRef.get(state), ({ session }) =>
					session?.id === person ? Effect.void : Effect.ignore(store.clearPrefix(own))
				)
			);
			return KeyValueStore.prefix(store, own);
		})
	);

export class Caller extends Context.Service<
	Caller,
	{
		readonly token: Effect.Effect<string>;
		readonly person: Effect.Effect<string>;
		readonly learning: <A extends { readonly person?: unknown }, E, R>(
			call: Effect.Effect<A, E, R>
		) => Effect.Effect<A, E, R>;
		readonly isStored: Effect.Effect<boolean>;
		readonly whileSignedIn: <A, E, R>(call: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
		readonly followSignedIn: <A, E, R>(changes: Stream.Stream<A, E, R>) => Stream.Stream<A, E, R>;
	}
>()('ui/Caller') {
	static readonly layer = (person: PersonId) => {
		const caller = Layer.effect(
			Caller,
			Effect.map(Sessions, ({ state, isEnded, isStored, learn }) => {
				const signedIn = SubscriptionRef.changes(state).pipe(
					Stream.filter(({ session, ended }) => session?.id === person && !ended),
					Stream.runHead,
					Effect.map(Option.getOrThrow)
				);
				const own = Effect.flatMap(SubscriptionRef.get(state), ({ session }) =>
					session?.id === person ? Effect.succeed(session) : Effect.never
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
					isStored,
					token: Effect.map(own, ({ token }) => token),
					person: Effect.map(own, ({ person }) => person),
					learning: (call) =>
						Effect.flatMap(own, (before) =>
							Effect.tap(call, ({ person: told }) =>
								told === undefined ? Effect.void : learn(before, told)
							)
						),
					whileSignedIn: (call) =>
						signedIn.pipe(
							Effect.flatMap(({ turn }) => Effect.tapError(call, endWith(turn))),
							Effect.retry({ while: isEnded })
						)
				};
			})
		);
		const cache = Query.layer({ idleTimeToLive: '1 hour' }).pipe(
			Layer.provide(QueryPersistence.layerKvs({ prefix: 'counts', maxAge: '30 days' })),
			Layer.provide(layerWithoutNarrowedCounts),
			Layer.provide(keptFor(person))
		);
		return Layer.merge(caller, cache);
	};
}
