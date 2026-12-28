import * as Effect from 'effect/Effect';
import { expect, test } from 'vitest';
import { generateFixtures } from '../fixtures.ts';
import { startDemo } from './server.ts';

test('a record that a test may not store is refused with its field and the limit', async () => {
	const { set } = await Effect.runPromise(generateFixtures(Date.UTC(2027, 0, 4, 12), 1000));
	const repairs = set.repairs.slice(0, 1).map((repair) => ({ ...repair, title: 'x'.repeat(400) }));
	await expect(
		Effect.runPromise(Effect.scoped(startDemo({ ...set, bookings: [], repairs })))
	).rejects.toThrow(/at most 80.*\["title"\]/s);
});
