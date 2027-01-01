import * as Effect from 'effect/Effect';
import { HtmlLocator } from 'effect/ui/html/testing';
import { beforeEach, expect, test, vi } from 'vitest';

beforeEach(() => {
	vi.resetModules();
});

test.each([
	['a text of its own', '/plays/new'],
	['a text in its lines', '/shows/new'],
	['a text that a chosen record brings', '/posters/new']
])('a form with %s in three languages has their switch', async (_, url) => {
	const { openTheatre } = await import('./testing/theatre.ts');
	await Effect.gen(function* () {
		const session = yield* openTheatre(url);
		yield* session.answered;
		yield* session.expect(HtmlLocator.role('radiogroup', { name: 'Language' })).toExist();
		expect(session.root.all(HtmlLocator.role('radio'))).toHaveLength(3);
	}).pipe(Effect.scoped, Effect.runPromise);
});
