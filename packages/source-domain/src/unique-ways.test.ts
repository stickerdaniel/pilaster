import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Layer from 'effect/Layer';
import * as Scope from 'effect/Scope';
import { SqlClient } from 'effect/sql/SqlClient';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { openMembers } from './testing/members.ts';
import { oneProcessWith } from './testing/one-process.ts';
import { startPostgres } from './testing/postgres.ts';

const databases = Scope.makeUnsafe();
let postgres: Effect.Success<typeof startPostgres>;
beforeAll(async () => {
	postgres = await Effect.runPromise(Effect.provideService(startPostgres, Scope.Scope, databases));
}, 60_000);
afterAll(() => Effect.runPromise(Scope.close(databases, Exit.void)));

test(
	'a unique index in the table: both creates are accepted, and the list stops',
	() =>
		Effect.runPromise(
			Effect.scoped(
				Effect.gen(function* () {
					const { client, store } = yield* postgres.emptyDatabase;
					const { ada, emailOf } = yield* openMembers({
						isUnique: false,
						store,
						host: oneProcessWith({}).pipe(Layer.provide(client), Layer.orDie) as never
					});
					const made = yield* ada.CreateMember({ id: 'a', name: 'A', email: 'x@club.test' });
					yield* ada.MemberCount({ search: '', filters: {} }, { atLeast: made.commits });
					yield* Effect.provide(
						Effect.flatMap(
							SqlClient,
							(sql) => sql`CREATE UNIQUE INDEX ON "Members" ("sort.email") WHERE "row" IS NOT NULL`
						),
						client
					);
					const second = yield* ada.CreateMember({ id: 'b', name: 'B', email: 'x@club.test' });
					expect([yield* emailOf('a'), yield* emailOf('b')]).toEqual([
						'x@club.test',
						'x@club.test'
					]);
					const third = yield* ada.CreateMember({ id: 'c', name: 'C', email: 'c@club.test' });
					const count = (atLeast: typeof second.commits) =>
						ada
							.MemberCount({ search: '', filters: {} }, { atLeast })
							.pipe(Effect.timeout('8 seconds'), Effect.exit);
					const [b, c] = yield* Effect.all([count(second.commits), count(third.commits)], {
						concurrency: 2
					});
					const plain = yield* ada.MemberCount({ search: '', filters: {} });
					console.log('unique index', JSON.stringify([b._tag, c._tag, plain]));
					expect(b._tag).toBe('Failure');
				})
			)
		),
	60_000
);
