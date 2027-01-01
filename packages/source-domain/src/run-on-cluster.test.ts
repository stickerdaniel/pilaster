import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Scope from 'effect/Scope';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { openMarket, rule } from './testing/market.ts';
import { startPostgres } from './testing/postgres.ts';
import { makeRunner } from './testing/runner.ts';

const openCluster = Effect.gen(function* () {
	const { url, emptyDatabase } = yield* startPostgres;
	const { store } = yield* emptyDatabase;
	const { host, join } = makeRunner(url);
	const market = yield* openMarket({ store, host, pace: { inATurn: 1, waits: [0] } });
	return { market, cluster: yield* join };
});

const scope = Scope.makeUnsafe();
let opened: Effect.Success<typeof openCluster>;
beforeAll(async () => {
	opened = await Effect.runPromise(Effect.provideService(openCluster, Scope.Scope, scope));
}, 120_000);
afterAll(() => Effect.runPromise(Scope.close(scope, Exit.void)));

const onCluster = <A, E>(
	scenario: (market: typeof opened.market) => Effect.Effect<A, E, Scope.Scope>
) =>
	Effect.runPromise(Effect.scoped(Effect.provideContext(scenario(opened.market), opened.cluster)));

const chosenBy = (id: string, ids: readonly string[]) => ({ id, chosen: { ids }, campaign: id });

test('a run changes each record, in the name of the person as the directory has them now', () =>
	onCluster(({ ada, people, stock, ended }) =>
		Effect.gen(function* () {
			const ids = ['a', 'b'];
			yield* stock(ids.map((id) => ({ id })));
			rule.dies = () => {
				people.set('ada', { id: 'ada', name: 'Ada Reed', role: 'seller', lacks: [] });
				return false;
			};
			yield* ada.PutOnSaleOnMany(chosenBy('spring', ids));
			expect(yield* ended('spring')).toMatchObject({
				stands: { how: 'done' },
				done: 2,
				leftOut: []
			});
			const found = yield* Effect.forEach(ids, (id) => ada.ProductDetails({ id }));
			expect(found.map((details) => details?.record)).toMatchObject(
				ids.map((id) => ({ id, state: 'onSale', campaign: 'spring' }))
			);
			expect(found.map((details) => details?.history[0])).toMatchObject([
				{ title: 'On sale', person: 'ada' },
				{ title: 'On sale', person: 'Ada Reed' }
			]);
		})
	));

test('a run leaves a record alone that its person may not see', () =>
	onCluster(({ ada, as, stock, ended }) =>
		Effect.gen(function* () {
			yield* stock([{ id: 'open' }, { id: 'closed', secret: true }]);
			const cy = yield* as('cy');
			yield* cy.PutOnSaleOnMany(chosenBy('summer', ['open', 'closed']));
			expect(yield* ended('summer', cy)).toMatchObject({
				done: 1,
				leftOut: [{ outcome: 'gone', count: 1 }]
			});
			const open = yield* ada.ProductDetails({ id: 'open' });
			expect(open).toMatchObject({ record: { state: 'onSale' }, history: [{ person: 'cy' }, {}] });
			const closed = yield* ada.ProductDetails({ id: 'closed' });
			expect(closed).toMatchObject({ record: { state: 'draft' }, history: [{ title: 'Created' }] });
		})
	));

test('a run brings back the records that another run archived', () =>
	onCluster(({ ada, stock, ended }) =>
		Effect.gen(function* () {
			const ids = ['one', 'two', 'three'];
			yield* stock(ids.map((id) => ({ id })));
			yield* ada.ArchiveProductOnMany({ id: 'away', chosen: { ids } });
			expect(yield* ended('away')).toMatchObject({ done: 3, leftOut: [] });
			yield* ada.RestoreProductOnMany({ id: 'back', chosen: { ids } });
			expect(yield* ended('back')).toMatchObject({ done: 3, leftOut: [] });
			const found = yield* Effect.forEach(ids, (id) => ada.ProductDetails({ id }));
			expect(found.map((details) => details?.record.archived)).toEqual([false, false, false]);
		})
	));
