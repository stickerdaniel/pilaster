import { availableParallelism } from 'node:os';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Schedule from 'effect/Schedule';
import * as Scope from 'effect/Scope';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { endingBefore } from './testing/ending.ts';
import { eventually, keepCustomer, openDatabase, progressOf } from './testing/erasing.ts';
import { startPostgres } from './testing/postgres.ts';

const EVERY_WRITE = process.env['CRASHES'] === 'all';
const A_FEW = 5;
const AT_ONCE = Math.min(5, availableParallelism());

const scope = Scope.makeUnsafe();
let postgres: Effect.Success<typeof startPostgres>;
beforeAll(async () => {
	postgres = await Effect.runPromise(Effect.provideService(startPostgres, Scope.Scope, scope));
}, 120_000);
afterAll(() => Effect.runPromise(Scope.close(scope, Exit.void)));

const crashedBefore = Effect.fnUntraced(function* (write: number, version: number) {
	const { places, quiet, serve } = yield* openDatabase(postgres);
	const ending = endingBefore(write);
	const first = yield* serve({ ending });
	yield* keepCustomer(first.ada, 'mug');
	yield* first.ada.ArchiveCustomerOnMany({ id: 'old', chosen: { ids: ['mug'] } });
	yield* eventually(
		first.ada.PilasterRunAnswer({ id: 'old' }),
		({ stands }) => stands._tag === 'Ended'
	);
	yield* Effect.sleep('1 second');
	yield* ending.begin;
	yield* Effect.forkScoped(Effect.exit(first.ada.DeleteCustomer({ id: 'mug' })));
	yield* Effect.raceFirst(
		ending.ended,
		Effect.repeat(
			Effect.suspend(() => progressOf(first.ada, 'mug')),
			{
				until: (state) => state === 'finished' && !ending.isOff(),
				schedule: Schedule.spaced('200 millis')
			}
		)
	).pipe(Effect.timeout('60 seconds'));
	if (!ending.isOff()) yield* Effect.sleep('2 seconds');
	yield* ending.rest;
	if (!ending.isOff())
		return { write, name: 'no end', names: ending.names, left: yield* places, early: false };
	yield* Effect.forkDetach(first.stop);
	yield* Effect.sleep('1 second');
	const { ada } = yield* serve({ version });
	const found = yield* ada.CustomerDetails({ id: 'mug' });
	const early = found?.deletion?.state === 'finished' && (yield* places).length > 0;
	const isRemoved = Effect.map(
		ada.CustomerDetails({ id: 'mug' }),
		(found) => found?.removed === true
	);
	yield* Effect.raceFirst(
		eventually(isRemoved, (isThere) => isThere, '120 seconds'),
		quiet('120 seconds')
	);
	if (!(yield* isRemoved)) yield* ada.DeleteCustomer({ id: 'mug' });
	yield* eventually(progressOf(ada, 'mug'), (state) => state === 'finished', '120 seconds');
	return {
		write,
		name: ending.names.at(-1) ?? '',
		names: ending.names,
		left: yield* places,
		early
	};
}, Effect.scoped);

test.concurrent.each([
	['the same version', 0],
	['a higher version', 1]
])(
	'a server ends in the middle of a deletion, and the next one, with %s, leaves nothing',
	(_, version) =>
		Effect.gen(function* () {
			const whole = yield* crashedBefore(Number.POSITIVE_INFINITY, version);
			const writes = whole.names.length;
			expect(whole.left).toEqual([]);
			const chosen = EVERY_WRITE
				? Array.from({ length: writes }, (_, index) => index + 1)
				: Array.from({ length: A_FEW }, (_, index) =>
						Math.ceil(((index + (version + 1) / 2) * writes) / A_FEW)
					);
			const ends = yield* Effect.forEach(
				chosen,
				(write) =>
					Effect.tap(crashedBefore(write, version), ({ name, left }) =>
						Effect.sync(() => console.log(`${write} of ${writes}, ${name}: ${left.length} left`))
					),
				{ concurrency: AT_ONCE }
			);
			expect(ends.filter(({ left, early }) => left.length > 0 || early)).toEqual([]);
		}).pipe(Effect.scoped, Effect.runPromise),
	EVERY_WRITE ? 3_000_000 : 240_000
);
