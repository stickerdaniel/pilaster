import * as Effect from 'effect/Effect';
import * as KeyValueStore from 'effect/persistence/KeyValueStore';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { expect, test } from 'vitest';
import { generateFixtures } from './fixtures.ts';
import { searchField, visit } from './testing/app.ts';
import { startDemo } from './testing/server.ts';

const { set } = Effect.runSync(generateFixtures(Date.UTC(2027, 0, 4, 12), 1000));
const few = { ...set, bookings: set.bookings.slice(0, 8) };
const WORD = 'Zanzibar';

type Session = Effect.Success<ReturnType<typeof visit>>;

const typed = (word: string) =>
	Effect.fn(function* (session: Session) {
		yield* session.type(searchField, word);
		yield* session.wait('1 second');
		yield* session.answered;
	});
const allButOne = Effect.fn(function* (session: Session) {
	for (const name of ['Select all rows', /^Select (?!all rows)/]) {
		const box = Locator.inside(HtmlLocator.role('table'), HtmlLocator.role('checkbox', { name }));
		yield* session.click(
			Locator.make('the first box', (root) => Locator.all(root, box).slice(0, 1))
		);
		yield* session.answered;
	}
});

const keptAfter = <E>(url: string, act?: (session: Session) => Effect.Effect<void, E>) =>
	Effect.gen(function* () {
		const { url: api } = yield* startDemo(few);
		const store = yield* Effect.provide(KeyValueStore.KeyValueStore, KeyValueStore.layerMemory);
		yield* Effect.gen(function* () {
			const session = yield* visit(api, { url, store });
			yield* session.answered;
			if (act) yield* act(session);
		}).pipe(Effect.scoped);
		return yield* Effect.forEach(yield* store.keys, (key) =>
			Effect.map(store.get(key), (value) => `${key} ${value}`)
		);
	}).pipe(Effect.scoped, Effect.runPromise);

const countsIn = (kept: readonly string[], of = 'Bookings') =>
	kept.filter((entry) => entry.includes(`${of}/CountRecords`));

test('the browser keeps the count of a whole list, and no word that a person searched for', async () => {
	const kept = await keptAfter('/bookings', typed(WORD));
	expect(countsIn(kept)).toHaveLength(1);
	expect(kept.join('\n')).not.toContain(WORD);
});

test('the browser keeps no count of a filtered list', async () => {
	expect(countsIn(await keptAfter(`/bookings?search=${WORD}`))).toEqual([]);
});

test('the browser keeps the count of a whole list, and none without the rows that a person left out', async () => {
	const kept = await keptAfter('/parts', allButOne);
	expect(countsIn(kept, 'Parts')).toHaveLength(1);
	expect(kept.join('\n')).not.toContain('except');
});
