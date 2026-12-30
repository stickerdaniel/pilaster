import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Scope from 'effect/Scope';
import { afterAll, beforeAll, test } from 'vitest';
import { leavesNothing, PATIENCE } from './testing/crashing.ts';
import { eventually, keepCustomer, openDatabase } from './testing/erasing.ts';
import { startPostgres } from './testing/postgres.ts';

const scope = Scope.makeUnsafe();
let postgres: Effect.Success<typeof startPostgres>;
beforeAll(async () => {
	postgres = await Effect.runPromise(Effect.provideService(startPostgres, Scope.Scope, scope));
}, 120_000);
afterAll(() => Effect.runPromise(Scope.close(scope, Exit.void)));

test.concurrent.each([
	['the same version', 0],
	['a higher version', 1]
])(
	'a server ends in the middle of a deletion, and the next one, with %s, leaves nothing',
	(_, version) =>
		leavesNothing(
			{
				open: Effect.suspend(() => openDatabase(postgres)),
				prepare: ({ ada }) =>
					Effect.gen(function* () {
						yield* keepCustomer(ada, 'mug');
						yield* ada.ArchiveCustomerOnMany({ id: 'old', chosen: { ids: ['mug'] } });
						yield* eventually(
							ada.PilasterRunAnswer({ id: 'old' }),
							({ stands }) => stands._tag === 'Ended'
						);
					}),
				remove: ({ ada }) => ada.DeleteCustomer({ id: 'mug' }),
				find: ({ ada }) => ada.CustomerDetails({ id: 'mug' })
			},
			version
		).pipe(Effect.scoped, Effect.runPromise),
	PATIENCE
);
