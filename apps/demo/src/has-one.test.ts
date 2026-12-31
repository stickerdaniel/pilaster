import * as Effect from 'effect/Effect';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { expect, test } from 'vitest';
import { openStreet } from './testing/open-street.ts';

test.each([
	['who may change it', '1'],
	['who may only read it', '10']
])('a person %s reads the one record that belongs to another in a list with one row', (_, person) =>
	Effect.gen(function* () {
		const { session } = yield* openStreet(person);
		yield* session.answered;
		const shops = HtmlLocator.role('region', { name: 'Shops' });
		const rows = session.root.all(
			Locator.inside(shops, Locator.inside(Locator.tag('tbody'), Locator.tag('tr')))
		);
		expect(rows.map(Locator.textOf)).toEqual([expect.stringContaining('Bakery')]);
		const links = session.root.all(Locator.inside(shops, Locator.tag('a')));
		expect(links.map(({ attrs }) => attrs?.['href'])).toContain('/shops/bakery');
	}).pipe(Effect.scoped, Effect.runPromise)
);
