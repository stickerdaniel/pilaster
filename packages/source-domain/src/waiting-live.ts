import * as Clock from 'effect/Clock';
import * as Effect from 'effect/Effect';
import { MOST_COUNTED, type Right, type Waiting } from '#repo/core/internal';
import type { Readings } from './notices-live.ts';
import { readerOf, type Person } from './reader.ts';
import { openCounts } from './store.ts';

export const waitingIn = Effect.fnUntraced(function* (
	{ holds }: { readonly holds: (person: never) => (right: Right) => boolean },
	readings: Readings
) {
	const counts = yield* openCounts;
	const counted = [...readings].filter(([, { listed }]) => {
		const { lenses, waits } = listed.resource();
		return waits !== undefined || lenses.some((lens) => lens.waits);
	});
	const readers = yield* Effect.forEach(counted, ([resource, { listed, log }]) =>
		Effect.map(readerOf({ holds }, listed, log), ({ waiting }) => ({ resource, waiting }))
	);

	return Effect.fn(function* (person: Person) {
		const now = yield* Clock.currentTimeMillis;
		const asked = yield* Effect.forEach(readers, ({ resource, waiting }) =>
			waiting(person, now).pipe(
				Effect.catchTag('RightMissing', () => Effect.succeed([])),
				Effect.map((found) => found.map((each) => ({ resource, ...each })))
			)
		);
		const rows = asked.flat();
		const found = yield* counts(rows, MOST_COUNTED);
		return rows.flatMap(({ resource, lens }, at): readonly Waiting[] => {
			const count = found[at];
			return count === undefined ? [] : [{ resource, ...(lens !== undefined && { lens }), count }];
		});
	});
});
