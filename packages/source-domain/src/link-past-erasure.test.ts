import { TABLE } from '@alchemy.run/effect-cluster/ObjectHost';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Scope from 'effect/Scope';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { eventually } from './testing/erasing.ts';
import { startPostgres } from './testing/postgres.ts';
import {
	add,
	deletes,
	fill,
	isGone,
	NOTE,
	openSupplies,
	type Client,
	type Scenario
} from './testing/unlinking.ts';

const scope = Scope.makeUnsafe();
let postgres: Effect.Success<typeof startPostgres>;
beforeAll(async () => {
	postgres = await Effect.runPromise(Effect.provideService(startPostgres, Scope.Scope, scope));
}, 120_000);
afterAll(() => Effect.runPromise(Scope.close(scope, Exit.void)));

const run = <A, E>(scenario: Scenario<A, E>) =>
	Effect.runPromise(
		Effect.scoped(
			Effect.flatMap(
				Effect.suspend(() => openSupplies(postgres)),
				scenario
			)
		)
	);

const LONG = 240_000;

const pastOf = (client: Client, resource: 'Products' | 'Suppliers', id: string) =>
	Effect.map(client.PilasterLinkPast({ resource, id, after: null }), ({ entries }) =>
		entries.map(({ person, what, other, link }) => [person, what, other, link])
	);

const deletesSupplier = Effect.fn(function* (client: Client, id: string) {
	yield* client.ArchiveSupplier({ id });
	yield* client.DeleteSupplier({ id });
	yield* eventually(
		Effect.map(client.SupplierDetails({ id }), (found) => found?.deletion?.state),
		(state) => state === 'finished'
	);
});

test.concurrent(
	'a deleted supplier leaves one entry for each person who sees every supplier and for the one who deleted it',
	() =>
		run((database) =>
			Effect.gen(function* () {
				const { ada, as } = yield* database.serve();
				yield* fill(ada);
				yield* add(ada, 'mug', 'acme', 'brio');
				yield* ada.UpdateSupply({ id: 'mug:acme', revision: 1, changes: { cost: 5 } });
				yield* add(ada, 'cap', 'acme');
				yield* ada.RemoveSupply({ id: 'cap:acme' });
				const people = {
					rob: yield* as('rob'),
					mia: yield* as('mia'),
					kai: yield* as('kai'),
					lea: yield* as('lea')
				};
				yield* deletesSupplier(people.lea, 'acme');
				const kept = ['Ada', 'added', 'Supplier brio', 'mug:brio'];
				const ended = ['Lea', 'ended', null, null];
				expect(yield* pastOf(ada, 'Products', 'mug')).toEqual([ended, kept]);
				expect(yield* pastOf(people.rob, 'Products', 'mug')).toEqual([ended, kept]);
				expect(yield* pastOf(people.lea, 'Products', 'mug')).toEqual([ended, kept]);
				expect(yield* pastOf(people.mia, 'Products', 'mug')).toEqual([kept]);
				expect(yield* pastOf(people.kai, 'Products', 'mug')).toEqual([]);
				expect(yield* pastOf(ada, 'Products', 'cap')).toEqual([]);
				expect(yield* pastOf(ada, 'Suppliers', 'acme')).toEqual([]);
				yield* deletesSupplier(ada, 'brio');
				const both = [['Ada', 'ended', null, null], ended];
				expect(yield* pastOf(ada, 'Products', 'mug')).toEqual(both);
				expect(yield* pastOf(people.rob, 'Products', 'mug')).toEqual(both);
				expect(yield* pastOf(people.lea, 'Products', 'mug')).toEqual([ended]);
				expect(yield* pastOf(people.mia, 'Products', 'mug')).toEqual([]);
				expect(yield* pastOf(people.kai, 'Products', 'mug')).toEqual([]);
			})
		),
	LONG
);

test.concurrent(
	'after a deletion no table of the past holds a value of the link, also not the one of a former version',
	() =>
		run((database) =>
			Effect.gen(function* () {
				const rowsIn = (table: string) => database.idsIn(table);
				const first = yield* database.serve();
				yield* fill(first.ada);
				yield* add(first.ada, 'mug', 'acme', 'brio');
				yield* eventually(rowsIn('SupplyPast'), (ids) => ids.length === 4);
				yield* database.atRest;
				yield* first.stop;
				const { ada } = yield* database.serve({ version: 1 });
				yield* ada.UpdateSupply({
					id: 'mug:acme',
					revision: 1,
					changes: { note: `${NOTE} again` }
				});
				yield* add(ada, 'cap', 'acme');
				yield* eventually(rowsIn('SupplyPast.1'), (ids) => ids.length === 7);
				expect(yield* pastOf(ada, 'Suppliers', 'acme')).toEqual([
					['Ada', 'added', 'Cap', 'cap:acme'],
					['Ada', 'updated', 'Mug', 'mug:acme'],
					['Ada', 'added', 'Mug', 'mug:acme']
				]);
				yield* deletes(ada, 'mug');
				yield* isGone(ada, 'mug', '120 seconds');
				expect(yield* rowsIn('SupplyPast')).toEqual([]);
				const ends = yield* database.sql<{ readonly object: string }>`SELECT DISTINCT object
					FROM ${database.sql(TABLE)} WHERE object LIKE ${'%mug:acme:%'}`;
				expect(ends).toEqual([]);
				expect(yield* rowsIn('SupplyPast.1')).toEqual([
					'cap:acme',
					'cap:acme:000000001',
					'mug:acme:000000003',
					'mug:brio:000000002'
				]);
				yield* ada.RemoveSupply({ id: 'cap:acme' });
				yield* deletes(ada, 'cap');
				yield* eventually(database.places, (places) => places.length === 0);
				expect(yield* pastOf(ada, 'Suppliers', 'acme')).toEqual([['Ada', 'ended', null, null]]);
			})
		),
	LONG
);

test.concurrent(
	'the row of an event and the link of a supplier with a number for a name stay apart',
	() =>
		run((database) =>
			Effect.gen(function* () {
				const { ada } = yield* database.serve();
				yield* fill(ada, ['acme', 'acme#000000001', 'acme:000000001']);
				yield* add(ada, 'mug', 'acme', 'acme#000000001', 'acme:000000001');
				yield* deletesSupplier(ada, 'acme');
				const past = yield* pastOf(ada, 'Products', 'mug');
				expect(past.map(([, what, other]) => [what, other])).toEqual([
					['ended', null],
					['added', 'Supplier acme:000000001'],
					['added', 'Supplier acme#000000001']
				]);
			})
		),
	LONG
);

test.concurrent(
	'the end names the person who deleted, also when a later release ends the deletion',
	() =>
		run((database) =>
			Effect.gen(function* () {
				const first = yield* database.serve({ erases: false, onRunner: true });
				yield* fill(first.ada);
				yield* add(first.ada, 'mug', 'acme');
				yield* deletes(first.ada, 'mug');
				yield* database.quiet();
				yield* first.stop;
				const { ada } = yield* database.serve();
				yield* isGone(ada, 'mug', '60 seconds');
				yield* eventually(
					pastOf(ada, 'Suppliers', 'acme'),
					([entry]) => entry?.[0] === 'Ada' && entry[1] === 'ended'
				);
			})
		),
	LONG
);
