import * as Domain from '@alchemy.run/domain';
import { multiplexedName } from '@alchemy.run/domain/DurableObjects';
import { migrate } from '@alchemy.run/effect-cluster/ObjectHost';
import * as Clock from 'effect/Clock';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Layer from 'effect/Layer';
import * as Logger from 'effect/Logger';
import * as Schema from 'effect/Schema';
import * as Scope from 'effect/Scope';
import { SqlClient } from 'effect/sql/SqlClient';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { openJournals } from './postgres-journal.ts';
import type { Journal } from './store.ts';
import { writingTo } from './testing/log.ts';
import { startPostgres, watchStatements } from './testing/postgres.ts';
import { makeTime } from './testing/time.ts';

const scope = Scope.makeUnsafe();
const run = <A, E>(effect: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.provideService(effect, Scope.Scope, scope));

let postgres: Effect.Success<typeof startPostgres>;
beforeAll(async () => {
	postgres = await run(startPostgres);
}, 120_000);
afterAll(() => run(Scope.close(scope, Exit.void)));

class Made extends Domain.Event('Made', { id: Schema.String }) {}
class Make extends Domain.Command('Make', { input: { id: Schema.String }, events: [Made] }) {}
const aggregateOf = <const Name extends string>(name: Name) =>
	class extends Domain.Aggregate(name, {
		id: Schema.String,
		state: Schema.Struct({}),
		initial: {},
		commands: [Make],
		keyOf: ({ id }) => id,
		decide: { Make: (_, { id }) => Effect.succeed([new Made({ id })]) },
		evolve: { Made: () => ({}) }
	}) {};
const Tool = aggregateOf('Tool');
const Shelf = aggregateOf('Shelf');
class Shop extends Domain.Model('My-Shop', { aggregates: [Tool] }) {}

const objectIn = (host: string, model: string, kind: string, id: string) =>
	`${host}${multiplexedName(model, kind, id)}`;

const openPlace = Effect.gen(function* () {
	const { client } = yield* postgres.emptyDatabase;
	const sql = yield* Effect.provide(SqlClient, yield* Layer.build(client));
	const keep = (object: string, at = 1) =>
		sql`INSERT INTO alchemy_domain_objects (object, key, value, at) VALUES
			(${object}, 'meta', ${JSON.stringify({ state: null, version: 2 })}, ${at}),
			(${object}, 'event:000000000001', ${JSON.stringify({ event: { _tag: 'Made' }, envelope: { seq: 1 } })}, ${at}),
			(${object}, 'event:000000000002', ${JSON.stringify({ event: { _tag: 'Changed' }, envelope: { seq: 2 } })}, ${at}),
			(${object}, 'routed', '{}', ${at})`;
	const told: string[] = [];
	const { layer, readingOf } = watchStatements();
	const { of } = openJournals(sql, Shop);
	const toolsIn = (aggregate: Domain.Aggregate.Any = Tool) =>
		of(aggregate).pipe(Effect.provide([Logger.layer([writingTo(told)]), layer]));
	return { toolsIn, told, readingOf, keep, migrated: migrate(sql) };
});

const idsIn = (journal: Journal | undefined) =>
	journal && Effect.map(journal.page(), (kept) => kept.map(({ id }) => id).toSorted());

test.each(['', 'Market/', 'acme.market/', 'acme/eu.west/market/'])(
	'the events of an aggregate are found on the host "%s", with the ids as people gave them',
	(host) =>
		run(
			Effect.gen(function* () {
				const { toolsIn, keep, migrated } = yield* openPlace;
				expect(yield* toolsIn()).toBeUndefined();
				yield* migrated;
				for (const [kind, id] of [
					['BigToolAggregate', 'a'],
					['ToolRowsProjection', 'a'],
					['ToolRowsProjectionV2Run', 'a'],
					['DomainDirectory', 'a/b'],
					['ZooAggregate', 'a/My_Shop.ToolAggregate/b']
				] as const)
					yield* keep(objectIn(host, 'My-Shop', kind, id));
				yield* keep(objectIn(host, 'Depot', 'ToolAggregate', 'of another model'));
				yield* keep('Basket/a.b');
				const before = yield* toolsIn();
				expect(yield* idsIn(before)!).toEqual([]);
				const ids = ['a', 'a.b/ToolAggregate/c', 'ü ä:%23', '~run', 'zzz'];
				for (const [nth, id] of ids.entries())
					yield* keep(objectIn(host, 'My-Shop', 'ToolAggregate', id), nth * 1000);
				const journal = (yield* toolsIn())!;
				expect(yield* idsIn(journal)!).toEqual(ids.toSorted());
				const [first, ...others] = yield* journal.page();
				expect(first?.version).toBe(2);
				expect(yield* journal.page(first?.id)).toEqual(others);
				expect((yield* journal.since(2500)).map(({ id }) => id).toSorted()).toEqual(
					['zzz', '~run'].toSorted()
				);
				const events = yield* journal.events(['zzz', 'nobody']);
				expect(events.map(({ id, event }) => `${id} ${event._tag}`)).toEqual([
					'zzz Made',
					'zzz Changed'
				]);
			})
		)
);

test('the server looks once for the place of the events, also for a list without records', () =>
	run(
		Effect.gen(function* () {
			const { toolsIn, readingOf, keep, migrated } = yield* openPlace;
			yield* migrated;
			yield* keep(objectIn('Market/', 'My-Shop', 'DomainDirectory', 'a'));
			const first = yield* toolsIn();
			expect(yield* idsIn(first)!).toEqual([]);
			expect(readingOf('alchemy_domain_objects')).toHaveLength(1);
			yield* toolsIn();
			expect(readingOf('alchemy_domain_objects')).toEqual([]);
			yield* keep(objectIn('Market/', 'My-Shop', 'ToolAggregate', 'a'));
			expect(yield* idsIn(first)!).toEqual(['a']);
		})
	));

test.each(['Depot', 'My-Shop.Depot'])(
	'the place of the model %s in the same database is no place of this one',
	(other) =>
		run(
			Effect.gen(function* () {
				const { toolsIn, keep, migrated } = yield* openPlace;
				yield* migrated;
				yield* keep(objectIn('Market/', other, 'ToolAggregate', 'a'));
				expect(yield* idsIn(yield* toolsIn())!).toEqual([]);
				yield* keep(objectIn('Fair/', 'My-Shop', 'ToolAggregate', 'b'));
				expect(yield* idsIn(yield* toolsIn())!).toEqual(['b']);
			})
		)
);

test("events of one model on two hosts are nobody's, and the log says so once", () =>
	run(
		Effect.gen(function* () {
			const { toolsIn, told, keep, migrated } = yield* openPlace;
			yield* migrated;
			yield* keep(objectIn('Market/', 'My-Shop', 'ToolAggregate', 'a'));
			yield* keep(objectIn('Old.Market/', 'My-Shop', 'ToolAggregate', 'a'));
			expect(yield* toolsIn()).toBeUndefined();
			expect(yield* toolsIn()).toBeUndefined();
			expect(told).toEqual([expect.stringContaining('Old.Market/My_Shop.ToolAggregate')]);
		})
	));

test('a host named like a class of Domain is no proof that there are no records', () =>
	run(
		Effect.gen(function* () {
			const { toolsIn, told, keep, migrated } = yield* openPlace;
			yield* migrated;
			yield* keep(objectIn('acme.MarketAggregate/', 'My-Shop', 'ToolAggregate', 'a'));
			expect(yield* toolsIn()).toBeUndefined();
			expect(told).toHaveLength(1);
		})
	));

test('an aggregate that the model does not hold has no journal, and the log names both once', () =>
	run(
		Effect.gen(function* () {
			const { toolsIn, told, keep, migrated } = yield* openPlace;
			yield* migrated;
			yield* keep(objectIn('Market/', 'Depot', 'ShelfAggregate', 'a'));
			expect(yield* toolsIn(Shelf)).toBeUndefined();
			expect(yield* toolsIn(Shelf)).toBeUndefined();
			expect(told).toEqual([expect.stringMatching(/My-Shop.*Shelf/)]);
		})
	));

test('tables in a database without events have no journal, and the log says so after a minute', () =>
	run(
		Effect.gen(function* () {
			const { toolsIn, told, migrated } = yield* openPlace;
			const { clock, jump } = yield* makeTime;
			const found = Effect.provideService(toolsIn(), Clock.Clock, clock);
			expect(yield* found).toBeUndefined();
			yield* jump('50 seconds');
			expect(yield* found).toBeUndefined();
			expect(told).toEqual([]);
			yield* jump('20 seconds');
			expect(yield* found).toBeUndefined();
			expect(yield* found).toBeUndefined();
			expect(told).toEqual([expect.stringContaining('has no table alchemy_domain_objects')]);
			yield* migrated;
			expect(yield* idsIn(yield* found)!).toEqual([]);
		})
	));
