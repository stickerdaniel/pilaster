import * as Effect from 'effect/Effect';
import type { Scope } from 'effect/Scope';
import * as Exit from 'effect/Exit';
import * as Scopes from 'effect/Scope';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { startPostgres } from './testing/postgres.ts';
import { receiptsOf } from './testing/receipts.ts';
import { openSupplying, type OpenSupplying } from './testing/supplies.ts';

const scope = Scopes.makeUnsafe();
let postgres: Effect.Success<typeof startPostgres>;
beforeAll(async () => {
	postgres = await Effect.runPromise(Effect.provideService(startPostgres, Scopes.Scope, scope));
}, 120_000);
afterAll(() => Effect.runPromise(Scopes.close(scope, Exit.void)));

type Client = OpenSupplying['ada'];
type AtLeast = NonNullable<Parameters<Client['PilasterLinkPast']>[1]>['atLeast'];
type Page = Effect.Success<ReturnType<Client['PilasterLinkPast']>>;

const fill = Effect.fn(function* (ada: Client) {
	yield* ada.CreateProduct({ id: 'mug', name: 'Mug' });
	yield* ada.CreateProduct({ id: 'cap', name: 'Cap' });
	yield* ada.CreateSupplier({ id: 'acme', name: 'ACME', secret: false });
	yield* ada.CreateSupplier({ id: 'brio', name: 'Brio', secret: false });
	yield* ada.CreateSupplier({ id: 'spy', name: 'Spy', secret: true });
});

const told = ({ what, other, person, values, changes }: Page['entries'][number]) => [
	person,
	what,
	other,
	...values.map(({ field, value }) => `${field} ${String(value)}`),
	...changes.map(({ field, before, after }) => `${field} ${String(before)} > ${String(after)}`)
];

const pastOf = (client: Client, id: string, atLeast: AtLeast) =>
	Effect.map(
		client.PilasterLinkPast(
			{ resource: id === 'mug' || id === 'cap' ? 'Products' : 'Suppliers', id, after: null },
			{ atLeast }
		),
		({ entries }) => entries.map(told)
	);

const removed = Effect.fn(function* (client: Client, id: string) {
	return (yield* client.RemoveSupply({ id })).commits;
});

const costs = Effect.fn(function* (client: Client, id: string, revision: number, cost: number) {
	return (yield* client.UpdateSupply({ id, revision, changes: { cost } })).commits;
});

describe.each(['memory', 'Postgres'] as const)('in %s', (kept) => {
	const run = <A, E>(scenario: (shop: OpenSupplying) => Effect.Effect<A, E, Scope>) =>
		Effect.runPromise(
			Effect.scoped(
				Effect.gen(function* () {
					const { store } = yield* postgres.emptyDatabase;
					return yield* scenario(yield* openSupplying(kept === 'memory' ? {} : { store }));
				})
			)
		);

	test('both records tell who linked them, changed the link and removed it, the newest first', () =>
		run(({ ada, as }) =>
			Effect.gen(function* () {
				yield* fill(ada);
				const rob = yield* as('rob');
				yield* rob.AddSupply({ product: ['mug'], supplier: ['acme'], cost: 4, note: 'by ship' });
				yield* costs(ada, 'mug:acme', 1, 5);
				const atLeast = yield* removed(rob, 'mug:acme');
				const entries = (other: string) => [
					['Rob', 'removed', other],
					['Ada', 'updated', other, 'cost 4 > 5'],
					['Rob', 'added', other, 'cost 4', 'note by ship']
				];
				expect(yield* pastOf(ada, 'mug', atLeast)).toEqual(entries('ACME'));
				expect(yield* pastOf(ada, 'acme', atLeast)).toEqual(entries('Mug'));
				expect(yield* pastOf(ada, 'cap', atLeast)).toEqual([]);
				expect(yield* pastOf(ada, 'none', atLeast)).toEqual([]);
			})
		));

	test('a link that is made again keeps what happened before, and each person reads the part they may see', () =>
		run(({ ada, as }) =>
			Effect.gen(function* () {
				yield* fill(ada);
				const lea = yield* as('lea');
				yield* ada.AddSupply({ product: ['mug'], supplier: ['acme'], cost: 500 });
				yield* removed(ada, 'mug:acme');
				const { commits } = yield* ada.AddSupply({
					product: ['mug'],
					supplier: ['acme'],
					cost: 60
				});
				const again = ['Ada', 'added', 'ACME', 'cost 60'];
				expect(yield* pastOf(ada, 'mug', commits)).toEqual([
					again,
					['Ada', 'removed', 'ACME'],
					['Ada', 'added', 'ACME', 'cost 500']
				]);
				expect(yield* pastOf(lea, 'mug', commits)).toEqual([again]);
			})
		));

	test('a person with a limit on the cost reads what the link holds below it, and nothing of a link above it', () =>
		run(({ ada, as }) =>
			Effect.gen(function* () {
				yield* fill(ada);
				const lea = yield* as('lea');
				yield* ada.AddSupply({ product: ['mug'], supplier: ['acme'], cost: 50 });
				const raised = yield* costs(ada, 'mug:acme', 1, 500);
				yield* ada.AddSupply({ product: ['mug'], supplier: ['brio'], cost: 500 });
				const lowered = yield* costs(ada, 'mug:brio', 1, 60);
				const seen = [['Ada', 'updated', 'Brio', 'cost 60']];
				const atLeast = [...raised, ...lowered];
				expect(yield* pastOf(lea, 'mug', atLeast)).toEqual(seen);
				expect(yield* pastOf(lea, 'acme', atLeast)).toEqual([]);
				expect(yield* pastOf(lea, 'brio', atLeast)).toEqual([['Ada', 'updated', 'Mug', 'cost 60']]);
				const gone = [...(yield* removed(ada, 'mug:acme')), ...(yield* removed(ada, 'mug:brio'))];
				expect(yield* pastOf(lea, 'mug', gone)).toEqual([['Ada', 'removed', 'Brio'], ...seen]);
				expect(yield* pastOf(lea, 'acme', gone)).toEqual([]);
				expect(yield* pastOf(ada, 'mug', gone)).toHaveLength(6);
			})
		));

	test('an entry whose other record is hidden is absent, and the pages stay full', () =>
		run(({ ada, as }) =>
			Effect.gen(function* () {
				yield* fill(ada);
				const mia = yield* as('mia');
				const ids = Array.from({ length: 60 }, (_, at) => `s${String(at).padStart(2, '0')}`);
				const suppliers = yield* Effect.forEach(
					ids,
					(id, at) => ada.CreateSupplier({ id, name: id, secret: at % 2 === 1 }),
					{ concurrency: 8 }
				);
				const links = yield* Effect.forEach(ids, (id) =>
					ada.AddSupply({ product: ['mug'], supplier: [id], cost: 4 })
				);
				const atLeast = receiptsOf([...suppliers, ...links]);
				const pagesOf = Effect.fn(function* (client: Client) {
					const pages: Page[] = [];
					let after: string | null = null;
					do {
						const page: Page = yield* client.PilasterLinkPast(
							{ resource: 'Products', id: 'mug', after },
							{ atLeast }
						);
						pages.push(page);
						after = page.next;
					} while (after !== null);
					return pages.map(({ entries }) => entries.map(({ other }) => other));
				});
				const newest = ids.toReversed();
				const open = newest.filter((_, at) => at % 2 === 1);
				expect(yield* pagesOf(ada)).toEqual([
					newest.slice(0, 25),
					newest.slice(25, 50),
					newest.slice(50)
				]);
				expect(yield* pagesOf(mia)).toEqual([open.slice(0, 25), open.slice(25)]);
				expect(yield* pastOf(mia, 's01', atLeast)).toEqual([]);
				expect(yield* pastOf(ada, 's01', atLeast)).toHaveLength(1);
			})
		));

	test('a person without a right to one of the two records or to the links reads nothing', () =>
		run(({ ada, as }) =>
			Effect.gen(function* () {
				yield* fill(ada);
				const [kai, zoe, ned] = [yield* as('kai'), yield* as('zoe'), yield* as('ned')];
				const { commits } = yield* ada.AddSupply({
					product: ['mug'],
					supplier: ['acme'],
					cost: 4,
					note: 'by ship'
				});
				expect(yield* pastOf(kai, 'mug', commits)).toEqual([]);
				expect(yield* pastOf(kai, 'acme', commits)).toEqual([]);
				expect(yield* pastOf(ned, 'mug', commits)).toEqual([]);
				expect(yield* pastOf(zoe, 'mug', commits)).toEqual([['Ada', 'added', 'ACME', 'cost 4']]);
			})
		));

	test('a person who sees one link by its ID reads the entries of this one alone', () =>
		run(({ ada, as }) =>
			Effect.gen(function* () {
				yield* fill(ada);
				const ida = yield* as('ida');
				const { commits } = yield* ada.AddSupply({
					product: ['mug'],
					supplier: ['acme', 'brio'],
					cost: 4
				});
				expect(yield* pastOf(ida, 'mug', commits)).toEqual([['Ada', 'added', 'ACME', 'cost 4']]);
				expect(yield* pastOf(ida, 'brio', commits)).toEqual([]);
			})
		));

	test('a place that nobody was given is refused', () =>
		run(({ ada }) =>
			Effect.gen(function* () {
				yield* fill(ada);
				yield* ada.AddSupply({ product: ['mug'], supplier: ['acme'], cost: 4 });
				for (const after of ['', 'x', '{"Supplies":"x"}', '{"Supplies":4}']) {
					const refused = yield* Effect.flip(
						ada.PilasterLinkPast({ resource: 'Products', id: 'mug', after })
					);
					expect(refused).toMatchObject({ _tag: 'CursorRefused' });
				}
			})
		));
});
