import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Scope from 'effect/Scope';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { clubOn } from '../../../packages/source-domain/src/testing/members.ts';
import { startPostgres } from '../../../packages/source-domain/src/testing/postgres.ts';
import { importsOf } from './testing/member-files.ts';

const databases = Scope.makeUnsafe();
let postgres: Effect.Success<typeof startPostgres>;
beforeAll(async () => {
	postgres = await Effect.runPromise(Effect.provideService(startPostgres, Scope.Scope, databases));
}, 120_000);
afterAll(() => Effect.runPromise(Scope.close(databases, Exit.void)));

const X = 'x@club.test';
const inRed = { number: 7, crewId: 'red' };
const unique = [['number', 'crewId']] as const;

const sharedBefore = Effect.fn(function* (held: object, release: object = {}) {
	const serve = yield* clubOn(postgres, release);
	const { ada, stop } = yield* serve({ isUnique: false });
	yield* ada.CreateCrew({ id: 'red', name: 'red' });
	for (const id of ['a', 'b']) {
		const { commits } = yield* ada.CreateMember({ id, name: id, ...held });
		yield* ada.MemberCount({ search: '', filters: {} }, { atLeast: commits });
	}
	yield* stop;
	const opened = yield* serve();
	return { ...opened, ...(yield* importsOf(opened)) };
});

test.each([
	['one email', { email: X }, {}, ['Name'], [], []],
	['one email that the file names', { email: X }, {}, ['Name', 'Email'], [X], [X]],
	['one number in one crew', inRed, { unique }, ['Name'], [], []],
	['one number that the file names', inRed, { unique }, ['Name', 'Number'], ['7'], ['7']]
] as const)(
	'two records that shared %s before get their new names',
	(_, held, release, heads, a, b) =>
		Effect.runPromise(
			Effect.scoped(
				Effect.gen(function* () {
					const { checkedOf, imported, recordOf } = yield* sharedBefore(held, release);
					const { book, wrong } = yield* checkedOf(
						['ID', ...heads],
						['a', 'Ada', ...a],
						['b', 'Bea', ...b]
					);
					expect(wrong()).toEqual([]);
					expect(yield* imported(book)).toEqual([]);
					expect(yield* recordOf('a')).toMatchObject({ name: 'Ada', ...held });
					expect(yield* recordOf('b')).toMatchObject({ name: 'Bea', ...held });
				})
			)
		)
);
