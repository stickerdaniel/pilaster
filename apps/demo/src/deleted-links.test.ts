import * as Effect from 'effect/Effect';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { expect, test } from 'vitest';
import { openYard } from './testing/crates.ts';

test('a deleted record loses its links, and one of another resource with the same ID keeps its own', () =>
	Effect.gen(function* () {
		const { client, open } = yield* openYard;
		yield* client.CreateCrate({ id: '7', name: 'Oak crate' });
		yield* client.CreateDriver({ id: '7', name: 'Ann' });
		yield* client.CreateTruck({
			id: 'van',
			name: 'Van',
			driverId: '7',
			crateId: '7',
			spareIds: ['7'],
			loads: [{ id: 'first', name: 'First', seal: 'A1', crateId: '7' }]
		});
		const linksOf = Effect.gen(function* () {
			const { root } = yield* open('/trucks/van');
			return root
				.all(Locator.inside(HtmlLocator.role('definition'), HtmlLocator.role('link')))
				.map(Locator.textOf);
		});
		expect(yield* linksOf).toEqual(['Ann', 'Oak crate', 'Oak crate', 'Oak crate']);
		yield* client.ArchiveCrate({ id: '7' });
		const { commits: atLeast } = yield* client.DeleteCrate({ id: '7' });
		yield* client.TruckDetails({ id: 'van' }, { atLeast });
		expect(yield* linksOf).toEqual(['Ann']);
	}).pipe(Effect.scoped, Effect.runPromise));
