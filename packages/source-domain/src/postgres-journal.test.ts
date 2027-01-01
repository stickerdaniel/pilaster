import { migrate } from '@alchemy.run/effect-cluster/ObjectHost';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Layer from 'effect/Layer';
import * as Scope from 'effect/Scope';
import { SqlClient } from 'effect/sql/SqlClient';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { openJournals } from './postgres-journal.ts';
import { startPostgres } from './testing/postgres.ts';

const scope = Scope.makeUnsafe();
const run = <A, E>(effect: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.provideService(effect, Scope.Scope, scope));

let postgres: Effect.Success<typeof startPostgres>;
beforeAll(async () => {
	postgres = await run(startPostgres);
}, 120_000);
afterAll(() => run(Scope.close(scope, Exit.void)));

const openPlace = Effect.gen(function* () {
	const { client } = yield* postgres.emptyDatabase;
	const sql = yield* Effect.provide(SqlClient, yield* Layer.build(client));
	const keep = (object: string, at = 1) =>
		sql`INSERT INTO alchemy_domain_objects (object, key, value, at) VALUES
			(${object}, 'meta', ${JSON.stringify({ state: null, version: 2 })}, ${at}),
			(${object}, 'event:000000000001', ${JSON.stringify({ event: { _tag: 'Made' }, envelope: { seq: 1 } })}, ${at}),
			(${object}, 'event:000000000002', ${JSON.stringify({ event: { _tag: 'Changed' }, envelope: { seq: 2 } })}, ${at}),
			(${object}, 'routed', '{}', ${at})`;
	return { journals: openJournals(sql), keep, migrated: migrate(sql) };
});

test('the events of an aggregate are found under the name of its host, with the ids as people gave them', () =>
	run(
		Effect.gen(function* () {
			const { journals, keep, migrated } = yield* openPlace;
			expect(yield* journals.of('Tool')).toBeUndefined();
			yield* migrated;
			const before = yield* journals.of('Tool');
			expect(yield* before!.page(undefined)).toEqual([]);
			const ids = ['a', 'a.b/ToolAggregate/c', 'ü ä:%23', '~run', 'zzz'];
			for (const [nth, id] of ids.entries())
				yield* keep(`Market/Shop.ToolAggregate/${id}`, nth * 1000);
			for (const other of ['BigToolAggregate/a', 'ToolRowsProjection/a', 'ZooAggregate/a'])
				yield* keep(`Market/Shop.${other}`);
			const journal = (yield* journals.of('Tool'))!;
			const kept = ids.map((id) => ({ id, version: 2 }));
			expect(
				(yield* journal.page(undefined)).toSorted(
					(one, other) => ids.indexOf(one.id) - ids.indexOf(other.id)
				)
			).toEqual(kept);
			const [first, ...others] = yield* journal.page(undefined);
			expect(yield* journal.page(first?.id)).toEqual(others);
			expect((yield* journal.page(undefined, 2500)).map(({ id }) => id).toSorted()).toEqual(
				['zzz', '~run'].toSorted()
			);
			const events = yield* journal.events(['zzz', 'nobody']);
			expect(events.map(({ id, event }) => `${id} ${event._tag}`)).toEqual([
				'zzz Made',
				'zzz Changed'
			]);
		})
	));

test("events of one aggregate under two names are nobody's", () =>
	run(
		Effect.gen(function* () {
			const { journals, keep, migrated } = yield* openPlace;
			yield* migrated;
			yield* keep('Market/Shop.ToolAggregate/a');
			yield* keep('Market/Depot.ToolAggregate/a');
			expect(yield* journals.of('Tool')).toBeUndefined();
			yield* keep('Market/Shop.ShelfAggregate/a');
			expect(yield* journals.of('Shelf')).toBeDefined();
		})
	));
