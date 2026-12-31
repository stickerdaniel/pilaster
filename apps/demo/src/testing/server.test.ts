import * as Effect from 'effect/Effect';
import type * as Scope from 'effect/Scope';
import { expect, test } from 'vitest';
import { generateFixtures } from '../fixtures.ts';
import { startDemo } from './server.ts';

const { set } = Effect.runSync(generateFixtures(Date.UTC(2027, 0, 4, 12), 1000));
const few = { ...set, bookings: set.bookings.slice(0, 1) };
const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

test('a record that a test may not store is refused with its field and the limit', async () => {
	const repairs = set.repairs.slice(0, 1).map((repair) => ({ ...repair, title: 'x'.repeat(400) }));
	await expect(run(startDemo({ ...few, repairs }))).rejects.toThrow(/at most 80.*\["title"\]/s);
});

test('a record with a key that the demo does not know is refused with that key', async () => {
	const repairs = set.repairs.slice(0, 2).map((repair) => ({ ...repair, dueOn: '2027-01-04' }));
	await expect(run(startDemo({ ...few, repairs }))).rejects.toThrow(
		/^repairs: .*\[0\]\["dueOn"\]/s
	);
});

test('a call without a field names it, also in the JSON of its end', () =>
	run(
		Effect.gen(function* () {
			const { client } = yield* startDemo(few);
			const chosen = { search: '', lens: 'Requests' } as never;
			const end = yield* Effect.exit(client.CloseRoomOnMany({ id: 'a run', chosen }));
			expect(JSON.stringify(end)).toMatch(/Missing key.*chosen.*filters/);
		})
	));
