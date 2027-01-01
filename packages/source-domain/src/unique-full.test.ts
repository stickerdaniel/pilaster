import type { Progress } from '@alchemy.run/domain/Projection';
import * as Clock from 'effect/Clock';
import type * as Context from 'effect/Context';
import * as Deferred from 'effect/Deferred';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Layer from 'effect/Layer';
import * as Schedule from 'effect/Schedule';
import * as Scope from 'effect/Scope';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { listedFor } from './origin.ts';
import { RecordStore } from './store.ts';
import { PilasterTaken, PilasterValueTaken } from './taken.ts';
import { endingBefore } from './testing/ending.ts';
import { clubOn, SORTS, type OpenMembers } from './testing/members.ts';
import { startPostgres } from './testing/postgres.ts';
import { makeTime } from './testing/time.ts';

const databases = Scope.makeUnsafe();
let postgres: Effect.Success<typeof startPostgres>;
beforeAll(async () => {
	postgres = await Effect.runPromise(Effect.provideService(startPostgres, Scope.Scope, databases));
}, 60_000);
afterAll(() => Effect.runPromise(Scope.close(databases, Exit.void)));

const X = 'x@club.test';
const next = { id: 'next', name: 'Next', email: X };
const FILLING = expect.objectContaining({ _tag: 'RecordTaken', id: '', reason: 'filling' });
const taken = expect.objectContaining({ _tag: 'RecordTaken', field: 'email', id: 'old' });

type Jump = Effect.Success<typeof makeTime>['jump'];

const timed = <A, E>(scenario: (jump: Jump) => Effect.Effect<A, E, Scope.Scope>) =>
	Effect.gen(function* () {
		const time = yield* makeTime;
		return yield* Effect.provideService(scenario(time.jump), Clock.Clock, time.clock);
	}).pipe(Effect.scoped, Effect.runPromise);

const rowsHeld = (isOpen: Deferred.Deferred<void>) => (store: Layer.Layer<RecordStore, unknown>) =>
	Layer.effect(
		RecordStore,
		Effect.map(RecordStore, (held) =>
			RecordStore.of({
				...held,
				table: (shape) =>
					Effect.map(held.table(shape), (table) => ({
						...table,
						write: (writes) => Effect.andThen(Deferred.await(isOpen), table.write(writes))
					}))
			})
		)
	).pipe(Layer.provide(store));

const reported = ({ here, MemberRecord }: OpenMembers) => {
	const progress = listedFor(MemberRecord.schema)?.rows.Progress as Context.Key<never, Progress>;
	return here(Effect.flatMap(progress, ({ history }) => history)).pipe(
		Effect.repeat({
			until: ({ complete }) => complete,
			schedule: Schedule.spaced('20 millis')
		}),
		Effect.timeout('40 seconds')
	);
};

const refusedOnceFull = ({ ada }: OpenMembers) =>
	Effect.flip(ada.CreateMember(next)).pipe(
		Effect.repeat({
			until: (end) => !('reason' in end),
			schedule: Schedule.spaced('50 millis')
		}),
		Effect.timeout('40 seconds')
	);

describe.concurrent.each(SORTS.filter(({ crew }) => crew === null))(
	'a table that fills again, $label',
	(sort) => {
		const filledBefore = Effect.fnUntraced(function* () {
			const serve = yield* clubOn(postgres, sort);
			const before = yield* serve({ isUnique: false });
			const { commits } = yield* before.ada.CreateMember({ ...next, id: 'old' });
			yield* before.ada.MemberCount({ search: '', filters: {} }, { atLeast: commits });
			yield* before.stop;
			return serve;
		});

		test('a value whose row comes after the report stays with its member', () =>
			timed((jump) =>
				Effect.gen(function* () {
					const serve = yield* filledBefore();
					const isOpen = yield* Deferred.make<void>();
					const club = yield* serve({ version: 1, isEarly: true, storeOver: rowsHeld(isOpen) });
					yield* reported(club);
					expect(yield* Effect.flip(club.ada.CreateMember(next))).toEqual(FILLING);
					yield* Deferred.succeed(isOpen, undefined);
					yield* jump('91 seconds');
					expect(yield* refusedOnceFull(club)).toEqual(taken);
				})
			));

		test('a server that stops before the last rows leaves the value with its member', () =>
			timed((jump) =>
				Effect.gen(function* () {
					const serve = yield* filledBefore();
					const ending = endingBefore(1);
					const never = yield* Deferred.make<void>();
					const before = yield* serve({
						version: 1,
						isEarly: true,
						ending,
						storeOver: rowsHeld(never)
					});
					yield* reported(before);
					yield* ending.begin;
					yield* Effect.raceFirst(
						ending.ended,
						Effect.exit(before.ada.CreateCrew({ id: 'red', name: 'Red' }))
					);
					expect(ending.isOff()).toBe(true);
					yield* Effect.forkDetach(before.stop);

					const after = yield* serve({ version: 1, isEarly: true });
					yield* reported(after);
					expect(yield* Effect.flip(after.ada.CreateMember(next))).toEqual(FILLING);
					yield* jump('61 seconds');
					yield* jump('30 seconds');
					expect(yield* refusedOnceFull(after)).toEqual(taken);
					expect(yield* after.holdersOf(X, ['old', 'next'])).toEqual(['old']);
				})
			));

		const untilFull = ({ ada }: OpenMembers, jump: Jump) =>
			Effect.flip(ada.CreateMember(next)).pipe(
				Effect.tap(() => jump('91 seconds')),
				Effect.repeat({ until: (end) => !('reason' in end) }),
				Effect.timeout('40 minutes')
			);

		test('a server takes the word of another one that saw the table full', () =>
			timed(() =>
				Effect.gen(function* () {
					const serve = yield* filledBefore();
					const first = yield* serve({ version: 1, isEarly: true });
					expect(yield* Effect.flip(first.ada.CreateMember(next))).toEqual(FILLING);
					yield* first.stop;
					const second = yield* serve({ version: 1, isEarly: true });
					expect(yield* Effect.flip(second.ada.CreateMember(next))).toEqual(FILLING);
					const seen = new PilasterValueTaken({ by: [], revision: 0, until: 1 });
					yield* second.here(
						Effect.flatMap(PilasterTaken, (marks) =>
							marks.import(`${sort.name}s.1`, [seen], { commandId: 'other', expectedVersion: 1 })
						)
					);
					expect(yield* refusedOnceFull(second)).toEqual(taken);
				})
			));

		test('the full table of a version counts for no higher one', () =>
			timed((jump) =>
				Effect.gen(function* () {
					const serve = yield* filledBefore();
					const before = yield* serve({ version: 1, isEarly: true });
					expect(yield* untilFull(before, jump)).toEqual(taken);
					yield* before.stop;
					const isOpen = yield* Deferred.make<void>();
					const after = yield* serve({ version: 2, isEarly: true, storeOver: rowsHeld(isOpen) });
					yield* reported(after);
					expect(yield* Effect.flip(after.ada.CreateMember(next))).toEqual(FILLING);
				})
			));

		test('a table that a higher version left unfinished frees no value after the way back', () =>
			timed((jump) =>
				Effect.gen(function* () {
					const serve = yield* filledBefore();
					const first = yield* serve({
						version: 1,
						isEarly: true,
						hold: (_, method) => (method === 'bfPush' ? Effect.never : Effect.void)
					});
					expect(yield* Effect.flip(first.ada.CreateMember(next))).toEqual(FILLING);
					yield* first.stop;
					const higher = yield* serve({ version: 2, isEarly: true });
					expect(yield* untilFull(higher, jump)).toEqual(taken);
					yield* higher.stop;
					const back = yield* serve({ version: 1, isEarly: true });
					yield* reported(back);
					expect(yield* Effect.flip(back.ada.CreateMember(next))).toEqual(FILLING);
					yield* jump('1 hour');
					expect(yield* Effect.flip(back.ada.CreateMember(next))).toEqual(FILLING);
				})
			));
	}
);
