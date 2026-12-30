import * as Effect from 'effect/Effect';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { expect, test } from 'vitest';
import { button, surface } from './testing/app.ts';
import { openYard } from './testing/crates.ts';

test.each(['/trucks/van', '/trucks'])(
	'Undo on %s says that somebody deleted the record for good meanwhile',
	(url) =>
		Effect.gen(function* () {
			const { client, open } = yield* openYard;
			const { commits: atLeast } = yield* client.CreateTruck({
				id: 'van',
				name: 'Van',
				driverId: null,
				crateId: null,
				spareIds: [],
				loads: []
			});
			yield* client.TruckCount({ search: '', filters: {} }, { atLeast });
			const session = yield* open(url);
			if (url === '/trucks') {
				yield* session.click(button('Actions for Van'));
				yield* session.click(HtmlLocator.role('menuitem', { name: 'Archive' }));
			} else yield* session.click(button('Archive'));
			yield* session.answered;
			yield* client.DeleteTruck({ id: 'van' });
			yield* session.click(button('Undo'));
			yield* session.answered;
			yield* session
				.expect(HtmlLocator.role('alert'))
				.toHaveText(/^Van is not restored\s*This truck is gone\.$/);
			yield* session
				.expect(Locator.inside(surface, Locator.attr('data-slot', 'badge')))
				.toHaveText('Removed');
			const found = yield* client.TruckDetails({ id: 'van' });
			expect(found?.removed).toBe(true);
		}).pipe(Effect.scoped, Effect.runPromise)
);
