import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Fiber from 'effect/Fiber';
import * as Scope from 'effect/Scope';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { Notices } from './notices.ts';
import { RecordStore } from './store.ts';
import { eventually, held } from './testing/erasing.ts';
import { startPostgres } from './testing/postgres.ts';
import {
	add,
	deletes,
	fill,
	imported,
	isGone,
	linkedIn,
	NOTE,
	openSupplies,
	type Scenario,
	type Supplies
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

const LONG = 90_000;
const ROWS = /^Supplying\.SupplyRows\d*Projection\//;
const THREE = /^Supplying\.SupplyRows1Projection\/.*s5 bfStart$/;
const VIEWS = /^Supplying\.Supply(Log|Changes)View\//;

const staysEmpty = ({ places }: Supplies) =>
	Effect.gen(function* () {
		expect(yield* places).toEqual([]);
		yield* Effect.sleep('1 second');
		expect(yield* places).toEqual([]);
	});

test.concurrent(
	'after a product is deleted, the database holds no value of its links, and those of others stay',
	() =>
		run((database) =>
			Effect.gen(function* () {
				const { ada } = yield* database.serve();
				yield* fill(ada);
				yield* add(ada, 'mug', 'acme', 'brio', 'coop');
				yield* ada.RemoveSupply({ id: 'mug:brio' });
				yield* ada.RemoveSupply({ id: 'mug:coop' });
				yield* add(ada, 'mug', 'coop');
				yield* ada.AddSupply({ product: ['cap'], supplier: ['acme'], cost: 7 });
				expect(yield* database.places).not.toEqual([]);
				yield* deletes(ada, 'mug');
				yield* isGone(ada, 'mug');
				yield* staysEmpty(database);
				expect(yield* linkedIn(ada)).toEqual(['cap:acme']);
				for (const id of ['mug:acme', 'mug:brio', 'mug:coop'])
					expect(yield* ada.SupplyDetails({ id })).toBeNull();
			})
		),
	LONG
);

test.concurrent(
	'the lines of a run over links lose what they hold of a deleted product, before and after',
	() =>
		run((database) =>
			Effect.gen(function* () {
				const { ada, here } = yield* database.serve();
				yield* fill(ada);
				yield* add(ada, 'mug', 'acme');
				yield* ada.AddSupply({ product: ['cap'], supplier: ['acme'], cost: 7 });
				const { runs } = yield* here(RecordStore);
				const plan = Effect.fn(function* (id: string) {
					yield* runs.enter(id, {
						person: 'ada',
						resource: 'Supplies',
						action: 'RemoveSupply',
						chosen: 2
					});
					yield* runs.reads(id, 'Supplies');
					yield* runs.plan(id, [
						{ id: 'cap:acme', input: 'kept', settled: null },
						{ id: 'mug:acme', input: NOTE, settled: null }
					]);
				});
				yield* plan('early');
				yield* deletes(ada, 'mug');
				yield* isGone(ada, 'mug');
				yield* staysEmpty(database);
				yield* plan('late');
				yield* staysEmpty(database);
				for (const id of ['early', 'late'])
					expect(yield* runs.open(id, 9)).toMatchObject([{ id: 'cap:acme', input: 'kept' }]);
			})
		),
	LONG
);

test.concurrent(
	'a notice about a link goes with a deleted product, before and after, and one about another link stays',
	() =>
		run((database) =>
			Effect.gen(function* () {
				const { ada, here } = yield* database.serve();
				yield* fill(ada);
				yield* add(ada, 'mug', 'acme', 'brio');
				yield* ada.AddSupply({ product: ['cap'], supplier: ['acme'], cost: 7 });
				const tell = (id: string, link: string, text: string) =>
					here(
						Effect.flatMap(Notices, ({ send }) =>
							send({
								id,
								to: { person: 'ada' },
								text,
								opens: { resourceName: 'Supplies', id: link }
							})
						)
					);
				yield* tell('early', 'mug:acme', NOTE);
				yield* tell('removed', 'mug:brio', NOTE);
				yield* tell('other', 'cap:acme', 'The price rose');
				yield* eventually(
					ada.PilasterPulse({ desk: null }),
					({ notices }) => notices?.unread === 3
				);
				yield* ada.RemoveSupply({ id: 'mug:brio' });
				yield* eventually(
					ada.PilasterPulse({ desk: null }),
					({ notices }) => notices?.unread === 2
				);
				yield* deletes(ada, 'mug');
				yield* isGone(ada, 'mug');
				yield* staysEmpty(database);
				yield* tell('late', 'mug:acme', NOTE);
				yield* tell('late too', 'mug:brio', NOTE);
				yield* staysEmpty(database);
				const later = yield* ada.PilasterPulse({ desk: null, notices: true });
				expect(later.notices?.list).toMatchObject([{ text: 'The price rose' }]);
			})
		),
	LONG
);

test.concurrent(
	'both ends of a link are deleted at once, and both deletions finish',
	() =>
		run((database) =>
			Effect.gen(function* () {
				const { ada } = yield* database.serve();
				yield* fill(ada);
				yield* add(ada, 'mug', 'acme', 'brio');
				yield* ada.ArchiveProduct({ id: 'mug' });
				yield* ada.ArchiveSupplier({ id: 'acme' });
				yield* Effect.all([ada.DeleteProduct({ id: 'mug' }), ada.DeleteSupplier({ id: 'acme' })], {
					concurrency: 2
				});
				yield* isGone(ada, 'mug');
				yield* eventually(
					Effect.map(ada.SupplierDetails({ id: 'acme' }), (found) => found?.deletion?.state),
					(state) => state === 'finished'
				);
				yield* staysEmpty(database);
			})
		),
	LONG
);

test.concurrent.each([
	['the tables', ROWS],
	['the views', VIEWS]
])(
	'a deletion while %s of the links are behind leaves nothing',
	(_, behind) =>
		run((database) =>
			Effect.gen(function* () {
				const gate = yield* held;
				const { ada } = yield* database.serve({
					hold: (object) => (behind.test(object) ? gate.wait : Effect.void)
				});
				yield* fill(ada);
				yield* add(ada, 'mug', 'acme', 'brio');
				yield* ada.RemoveSupply({ id: 'mug:brio' });
				yield* deletes(ada, 'mug');
				yield* Effect.sleep('3 seconds');
				yield* gate.open;
				yield* isGone(ada, 'mug', '60 seconds');
				yield* staysEmpty(database);
			})
		),
	LONG
);

test.concurrent(
	'links on their way during a deletion are refused or go with it',
	() =>
		run((database) =>
			Effect.gen(function* () {
				const suppliers = Array.from({ length: 20 }, (_, at) => `s${at}`);
				const { ada } = yield* database.serve();
				yield* fill(ada, suppliers);
				yield* ada.ArchiveProduct({ id: 'mug' });
				yield* ada.RestoreProduct({ id: 'mug' });
				const adding = yield* Effect.forkScoped(
					Effect.forEach(suppliers, (supplier) => Effect.exit(add(ada, 'mug', supplier)), {
						concurrency: 20
					})
				);
				yield* Effect.sleep('300 millis');
				yield* deletes(ada, 'mug');
				yield* isGone(ada, 'mug', '60 seconds');
				yield* Fiber.await(adding);
				yield* staysEmpty(database);
			})
		),
	LONG
);

test.concurrent(
	'links that a script brings after the deletion of their product are left out',
	() =>
		run((database) =>
			Effect.gen(function* () {
				const { ada, here, SupplyRecord } = yield* database.serve();
				yield* fill(ada);
				yield* add(ada, 'mug', 'acme');
				yield* deletes(ada, 'mug');
				yield* isGone(ada, 'mug');
				const links = [
					{ product: 'mug', supplier: 'acme', cost: 12, note: NOTE },
					{ product: 'mug', supplier: 'brio', cost: 12, note: NOTE },
					{ product: 'cap', supplier: 'brio', cost: 7 }
				];
				yield* here(SupplyRecord.bring(links, { commandId: 'late' }));
				yield* eventually(linkedIn(ada), (ids) => ids.length > 0);
				yield* staysEmpty(database);
				expect(yield* linkedIn(ada)).toEqual(['cap:brio']);
			})
		),
	LONG
);

test.concurrent(
	'a link is left out when its product is deleted while a script brings it',
	() =>
		run((database) =>
			Effect.gen(function* () {
				const { ada, here, SupplyRecord } = yield* database.serve();
				yield* fill(ada);
				const [arrived, gate] = [yield* held, yield* held];
				const bringing = Effect.gen(function* () {
					const lists = yield* SupplyRecord.End;
					yield* SupplyRecord.bring([{ product: 'mug', supplier: 'acme', cost: 12, note: NOTE }], {
						commandId: 'meanwhile'
					}).pipe(
						Effect.provideService(SupplyRecord.End, {
							...lists,
							get: (id) => Effect.andThen(Effect.andThen(arrived.open, gate.wait), lists.get(id))
						})
					);
				});
				const script = yield* Effect.forkScoped(here(bringing));
				yield* arrived.wait;
				yield* deletes(ada, 'mug');
				yield* isGone(ada, 'mug');
				yield* gate.open;
				yield* Fiber.join(script);
				yield* staysEmpty(database);
			})
		),
	LONG
);

test.concurrent(
	'a link that a script brings for a product that an earlier release deleted is left out',
	() =>
		run((database) =>
			Effect.gen(function* () {
				const earlier = yield* database.serve({ linked: false });
				yield* fill(earlier.ada);
				yield* deletes(earlier.ada, 'mug');
				yield* isGone(earlier.ada, 'mug');
				yield* earlier.stop;
				const { ada, here, SupplyRecord } = yield* database.serve();
				const links = [
					{ product: 'mug', supplier: 'acme', cost: 12, note: NOTE },
					{ product: 'cap', supplier: 'acme', cost: 7 }
				];
				yield* here(SupplyRecord.bring(links, { commandId: 'move' }));
				yield* eventually(linkedIn(ada), (ids) => ids.length > 0);
				yield* staysEmpty(database);
				expect(yield* linkedIn(ada)).toEqual(['cap:acme']);
			})
		),
	LONG
);

test.concurrent.each([
	['brought while the tables are behind', 'bring'],
	['imported alone, and it stands in the table', 'import'],
	['imported alone and removed before', 'removed']
])(
	'a link %s goes with its product',
	(_, way) =>
		run((database) =>
			Effect.gen(function* () {
				const gate = yield* held;
				const shop = yield* database.serve({
					hold: (object) => (way === 'bring' && ROWS.test(object) ? gate.wait : Effect.void)
				});
				const { ada, here, SupplyRecord } = shop;
				yield* fill(ada);
				if (way === 'bring')
					yield* here(
						SupplyRecord.bring([{ product: 'mug', supplier: 'acme', cost: 12, note: NOTE }], {
							commandId: 'first'
						})
					);
				else {
					yield* imported(shop, 'acme', ...(way === 'removed' ? (['remove'] as const) : []));
					yield* eventually(database.idsIn('Supplies'), (ids) => ids.length === 1);
					if (way === 'removed') yield* eventually(linkedIn(ada), (ids) => ids.length === 0);
				}
				yield* deletes(ada, 'mug');
				yield* Effect.sleep('2 seconds');
				yield* gate.open;
				yield* isGone(ada, 'mug', '60 seconds');
				yield* staysEmpty(database);
			})
		),
	LONG
);

test.concurrent(
	'an imported link that an older table alone names goes with its product',
	() =>
		run((database) =>
			Effect.gen(function* () {
				const first = yield* database.serve();
				yield* fill(first.ada);
				yield* imported(first, 'acme');
				yield* eventually(database.idsIn('Supplies'), (ids) => ids.length === 1);
				yield* database.atRest;
				yield* first.stop;
				const gate = yield* held;
				const { ada } = yield* database.serve({
					version: 1,
					before: (step) => (step === 'look' ? gate.wait : Effect.void),
					hold: (object) => (ROWS.test(object) ? gate.wait : Effect.void)
				});
				yield* deletes(ada, 'mug');
				yield* Effect.sleep('2 seconds');
				expect(yield* database.idsIn('Supplies.1')).toEqual([]);
				yield* gate.open;
				yield* isGone(ada, 'mug', '60 seconds');
				yield* staysEmpty(database);
			})
		),
	LONG
);

test.concurrent.each([
	['before the tables of a higher version fill', 'empty'],
	['while the tables of a higher version fill', 'partly full'],
	['after the tables of a higher version filled', 'full']
])(
	'ten of 30 links go when their product is deleted %s',
	(_, start) =>
		run((database) =>
			Effect.gen(function* () {
				const first = yield* database.serve();
				const suppliers = Array.from({ length: 10 }, (_, at) => `s${at}`);
				const products = ['cap', 'cup'];
				yield* fill(first.ada, suppliers);
				yield* first.ada.CreateProduct({ id: 'cup', name: 'Cup' });
				yield* add(first.ada, 'mug', ...suppliers);
				yield* first.ada.AddSupply({ product: products, supplier: suppliers, cost: 7 });
				yield* first.ada.ArchiveProduct({ id: 'mug' });
				yield* database.atRest;
				yield* first.stop;
				const gate = yield* held;
				let waits = { empty: ROWS, 'partly full': THREE }[start];
				const { ada } = yield* database.serve({
					version: 1,
					before: (step) => (step === 'look' && start !== 'full' ? gate.wait : Effect.void),
					hold: (object, method) => (waits?.test(`${object} ${method}`) ? gate.wait : Effect.void)
				});
				const rows = Effect.map(database.idsIn('Supplies.1'), (ids) => ids.length);
				const wanted = { empty: 0, 'partly full': 27, full: 30 }[start];
				yield* eventually(rows, (count) => count === wanted, '60 seconds');
				waits ??= ROWS;
				yield* ada.DeleteProduct({ id: 'mug' });
				yield* Effect.sleep('3 seconds');
				expect(yield* rows).toBe(wanted);
				const { deletion } = (yield* ada.ProductDetails({ id: 'mug' })) ?? {};
				expect(deletion?.state).toBe('running');
				yield* gate.open;
				yield* isGone(ada, 'mug', '60 seconds');
				yield* staysEmpty(database);
				yield* eventually(ada.SupplyCount({ search: '', filters: {} }), (count) => count === 20);
			})
		),
	LONG
);
