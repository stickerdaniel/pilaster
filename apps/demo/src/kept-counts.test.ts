import * as Effect from 'effect/Effect';
import * as KeyValueStore from 'effect/persistence/KeyValueStore';
import { expect, test } from 'vitest';
import { generateFixtures } from './fixtures.ts';
import { searchField, visit } from './testing/app.ts';
import { startDemo } from './testing/server.ts';

const { set } = Effect.runSync(generateFixtures(Date.UTC(2027, 0, 4, 12), 1000));
const few = { ...set, bookings: set.bookings.slice(0, 8) };
const WORD = 'Zanzibar';

const keptAfter = (url: string, word?: string) =>
	Effect.gen(function* () {
		const { url: api } = yield* startDemo(few);
		const store = yield* Effect.provide(KeyValueStore.KeyValueStore, KeyValueStore.layerMemory);
		yield* Effect.gen(function* () {
			const session = yield* visit(api, { url, store });
			yield* session.answered;
			if (word === undefined) return;
			yield* session.type(searchField, word);
			yield* session.wait('1 second');
			yield* session.answered;
		}).pipe(Effect.scoped);
		return yield* Effect.forEach(yield* store.keys, (key) =>
			Effect.map(store.get(key), (value) => `${key} ${value}`)
		);
	}).pipe(Effect.scoped, Effect.runPromise);

const countsIn = (kept: readonly string[]) =>
	kept.filter((entry) => entry.includes('Bookings/CountRecords'));

test('the browser keeps the count of a whole list, and no word that a person searched for', async () => {
	const kept = await keptAfter('/bookings', WORD);
	expect(countsIn(kept)).toHaveLength(1);
	expect(kept.join('\n')).not.toContain(WORD);
});

test('the browser keeps no count of a filtered list', async () => {
	expect(countsIn(await keptAfter(`/bookings?search=${WORD}`))).toEqual([]);
});
