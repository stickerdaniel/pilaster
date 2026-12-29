import * as Effect from 'effect/Effect';
import { expect, test } from 'vitest';
import { startPostgres } from './testing/postgres.ts';
import { makeStorage, openReports } from './testing/reports.ts';
import { makeRunner } from './testing/runner.ts';

test(
	'a work on a cluster gives a clerk a file without the values that are hidden from them, and a deletion removes it',
	() =>
		Effect.gen(function* () {
			const { url, emptyDatabase } = yield* startPostgres;
			const { store } = yield* emptyDatabase;
			const { host, join } = makeRunner(url);
			const storage = makeStorage();
			const { as, ended, isErased, remove, stock } = yield* openReports({ store, host, storage });
			const cluster = yield* join;
			yield* Effect.gen(function* () {
				yield* stock([
					{ id: 'mug', cost: 900_001 },
					{ id: 'cup', cost: 900_002 }
				]);
				const cy = yield* as('cy');
				yield* cy.StockFile({ id: 'file', of: 'all' });
				expect(yield* ended('file', cy)).toEqual({ how: 'done', reason: null });
				expect(storage.texts()).toEqual(['cup,Product cup,1,closed\nmug,Product mug,1,closed\n']);
				expect(yield* cy.PilasterResult({ id: 'file' })).toMatchObject({ _tag: 'File' });
				yield* remove('mug');
				yield* isErased('mug');
				expect(storage.files.size).toBe(0);
				expect(yield* cy.PilasterResult({ id: 'file' })).toEqual({ _tag: 'Erased' });
			}).pipe(Effect.provideContext(cluster));
		}).pipe(Effect.scoped, Effect.runPromise),
	120_000
);
