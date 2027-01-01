import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Layer from 'effect/Layer';
import * as Scope from 'effect/Scope';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { layerPostgres } from './postgres.ts';
import { placeOf, printOf } from './taken.ts';
import { endingBefore, type Ending } from './testing/ending.ts';
import { openPlaces } from './testing/erasing.ts';
import { openMembers } from './testing/members.ts';
import { oneProcessWith } from './testing/one-process.ts';
import { startPostgres } from './testing/postgres.ts';

const scope = Scope.makeUnsafe();
let postgres: Effect.Success<typeof startPostgres>;
beforeAll(async () => {
	postgres = await Effect.runPromise(Effect.provideService(startPostgres, Scope.Scope, scope));
}, 120_000);
afterAll(() => Effect.runPromise(Scope.close(scope, Exit.void)));

const EMAIL = 'x@club.test';
const rule = { fields: ['email'], exact: [] } as const;
const place = placeOf('Member', rule, printOf(rule, { email: EMAIL }) ?? '');

const stoppedBefore = Effect.fnUntraced(function* (write: number, step: 'create' | 'rename') {
	const { database } = yield* openPlaces(postgres);
	const serve = Effect.fnUntraced(function* (ending?: Ending) {
		const server = yield* Scope.make();
		yield* Effect.addFinalizer(() => Scope.close(server, Exit.void));
		const plain = layerPostgres(database);
		const opened = yield* openMembers({
			store: ending ? Layer.provide(ending.layerStore, plain) : plain,
			host: oneProcessWith(ending?.seams ?? {}).pipe(Layer.provide(database), Layer.orDie) as never
		}).pipe(Scope.provide(server));
		return { ...opened, stop: Scope.close(server, Exit.void) };
	});
	const ending = endingBefore(write);
	const first = yield* serve(ending);
	if (step === 'rename')
		yield* first.ada.CreateMember({ id: 'first', name: 'F', email: 'old@club.test' });
	yield* Effect.sleep('300 millis');
	yield* ending.begin;
	const change: Effect.Effect<unknown, unknown> =
		step === 'create'
			? first.ada.CreateMember({ id: 'first', name: 'F', email: EMAIL })
			: first.ada.UpdateMember({ id: 'first', revision: 1, changes: { email: EMAIL } });
	yield* Effect.raceFirst(
		ending.ended,
		Effect.andThen(Effect.exit(change), Effect.sleep('300 millis'))
	);
	yield* ending.rest;
	const { names } = ending;
	if (!ending.isOff()) return { names, name: 'no end' };
	yield* Effect.forkDetach(first.stop);
	yield* Effect.sleep('300 millis');
	const second = yield* serve();
	const since = Date.now();
	const sent = second.ada.CreateMember({ id: 'second', name: 'S', email: EMAIL });
	const end = yield* Effect.result(sent).pipe(Effect.timeout('60 seconds'));
	const emails = [yield* second.emailOf('first'), yield* second.emailOf('second')];
	const claimed = (yield* second.claimed(place)) as { readonly by: readonly string[] };
	return {
		names,
		name: names.at(-1),
		end: end._tag,
		refusal: end._tag === 'Failure' ? JSON.stringify(end.failure) : null,
		emails,
		holders: emails.filter((email) => email === EMAIL).length,
		by: claimed.by,
		took: Date.now() - since
	};
}, Effect.scoped);

test.each(['create', 'rename'] as const)(
	'a server that stops before any write of a %s leaves the value with one member or free',
	(step) =>
		Effect.runPromise(
			Effect.gen(function* () {
				const whole = yield* stoppedBefore(Number.POSITIVE_INFINITY, step);
				console.log(`${step} writes`, whole.names.length, JSON.stringify(whole.names));
				const ends = yield* Effect.forEach(
					whole.names.map((_, index) => index + 1),
					(write) =>
						Effect.tap(stoppedBefore(write, step), (found) =>
							Effect.sync(() =>
								console.log(step, write, JSON.stringify({ ...found, names: undefined }))
							)
						),
					{ concurrency: 5 }
				);
				expect(
					ends.filter(({ end }) => end !== undefined && !['Success', 'Failure'].includes(end))
				).toEqual([]);
				expect(ends.filter(({ name, holders }) => name !== 'no end' && holders !== 1)).toEqual([]);
			})
		),
	120_000
);
