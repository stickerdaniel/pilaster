import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Scope from 'effect/Scope';
import { afterAll, beforeAll, test } from 'vitest';
import { leavesNothing, PATIENCE } from './testing/crashing.ts';
import { eventually } from './testing/erasing.ts';
import { startPostgres } from './testing/postgres.ts';
import { add, fill, imported, linkedIn, openSupplies, type Client } from './testing/unlinking.ts';

const scope = Scope.makeUnsafe();
let postgres: Effect.Success<typeof startPostgres>;
beforeAll(async () => {
	postgres = await Effect.runPromise(Effect.provideService(startPostgres, Scope.Scope, scope));
}, 120_000);
afterAll(() => Effect.runPromise(Scope.close(scope, Exit.void)));

const ENDS = 'acme: Ada ended, brio: , coop: Ada ended';

const endsIn = (ada: Client) =>
	Effect.map(
		Effect.forEach(['acme', 'brio', 'coop'], (id) =>
			Effect.map(
				ada.PilasterLinkPast({ resource: 'Suppliers', id, after: null }),
				({ entries }) => `${id}: ${entries.map(({ person, what }) => `${person} ${what}`).join()}`
			)
		),
		(told) => told.join(', ')
	);

test.concurrent.each([
	['the same version', 0],
	['a higher version', 1]
])(
	'a server ends while it removes the links of a product, and the next one, with %s, leaves nothing',
	(_, version) =>
		leavesNothing(
			{
				open: Effect.suspend(() => openSupplies(postgres)),
				prepare: (shop) =>
					Effect.gen(function* () {
						const { ada } = shop;
						yield* fill(ada);
						yield* add(ada, 'mug', 'acme', 'brio');
						yield* ada.RemoveSupply({ id: 'mug:brio' });
						yield* imported(shop, 'coop');
						yield* eventually(linkedIn(ada), (ids) => ids.join() === 'mug:acme,mug:coop');
						yield* ada.ArchiveProduct({ id: 'mug' });
					}),
				remove: ({ ada }) => ada.DeleteProduct({ id: 'mug' }),
				find: ({ ada }) => ada.ProductDetails({ id: 'mug' }),
				mistakes: ({ ada }) =>
					Effect.gen(function* () {
						yield* Effect.exit(eventually(endsIn(ada), (told) => told === ENDS));
						const told = yield* endsIn(ada);
						return told === ENDS ? [] : [told];
					})
			},
			version
		).pipe(Effect.scoped, Effect.runPromise),
	PATIENCE
);
