import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import type * as Scope from 'effect/Scope';
import * as Result from 'effect/Result';
import * as Admin from '#repo/core/internal';
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from 'vitest';
import { oneProcessWith } from './testing/one-process.ts';
import { openMembers } from './testing/members.ts';
import { startPostgres } from './testing/postgres.ts';
import * as Exit from 'effect/Exit';
import * as ScopeOf from 'effect/Scope';

const between = vi.hoisted(() => ({
	run: undefined as (() => Effect.Effect<unknown, unknown>) | undefined,
	isAtWork: false
}));
afterEach(() => void Object.assign(between, { run: undefined, isAtWork: false }));

vi.mock(import('./standing.ts'), async (original) => {
	const standing = await original();
	const somebodyElse = Effect.suspend(() => {
		const { run } = between;
		if (!run || between.isAtWork) return Effect.void;
		between.isAtWork = true;
		between.run = undefined;
		return run().pipe(Effect.orDie, Effect.ensuring(Effect.sync(() => (between.isAtWork = false))));
	});
	return {
		...standing,
		withStanding:
			(...asked) =>
			(send) =>
				standing.withStanding(...asked)(Effect.andThen(somebodyElse, send)),
		guardsWith: (person) =>
			Layer.effect(
				standing.Standings,
				Effect.gen(function* () {
					const guard = yield* standing.Standings;
					return (effect, call) => guard(Effect.andThen(somebodyElse, effect), call);
				})
			).pipe(Layer.provide(standing.guardsWith(person)))
	};
});

const databases = ScopeOf.makeUnsafe();
let postgres: Effect.Success<typeof startPostgres>;
beforeAll(async () => {
	postgres = await Effect.runPromise(
		Effect.provideService(startPostgres, ScopeOf.Scope, databases)
	);
}, 60_000);
afterAll(() => Effect.runPromise(ScopeOf.close(databases, Exit.void)));

const inMemory = openMembers();
const onPostgres = Effect.gen(function* () {
	const { client, store } = yield* postgres.emptyDatabase;
	return yield* openMembers({
		store,
		host: oneProcessWith({}).pipe(Layer.provide(client), Layer.orDie) as never
	});
});

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));
const taken = (id: string, more: object = {}) =>
	expect.objectContaining({ _tag: 'RecordTaken', field: 'email', id, ...more });

describe.each([
	['in memory', inMemory],
	['on Postgres', onPostgres]
] as const)('a unique email %s', (_, open) => {
	test('two creates at the same moment leave one member', () =>
		run(
			Effect.gen(function* () {
				const { ada, bo, emailOf } = yield* open as typeof inMemory;
				between.run = () => bo.CreateMember({ id: 'second', name: 'B', email: 'x@club.test' });
				const refused = yield* Effect.flip(
					ada.CreateMember({ id: 'first', name: 'A', email: 'X@club.test ' })
				);
				expect(refused).toEqual(taken(''));
				expect(yield* emailOf('first')).toBe(null);
				expect(yield* emailOf('second')).toBe('x@club.test');
				const again = yield* Effect.flip(
					ada.CreateMember({ id: 'first', name: 'A', email: 'X@club.test ' })
				);
				expect(again).toEqual(taken('second'));
			})
		));

	test('twenty creates at once leave one member', () =>
		run(
			Effect.gen(function* () {
				const { ada } = yield* open as typeof inMemory;
				const ends = yield* Effect.forEach(
					Array.from({ length: 20 }, (_, index) => `m${index}`),
					(id) => Effect.result(ada.CreateMember({ id, name: id, email: 'x@club.test' })),
					{ concurrency: 'unbounded' }
				);
				expect(ends.filter(({ _tag }) => _tag === 'Success')).toHaveLength(1);
			})
		));

	test('a rename onto a taken value is refused, a value given up is free at once', () =>
		run(
			Effect.gen(function* () {
				const { ada } = yield* open as typeof inMemory;
				yield* ada.CreateMember({ id: 'a', name: 'A', email: 'a@club.test' });
				yield* ada.CreateMember({ id: 'b', name: 'B', email: 'b@club.test' });
				const onto = { id: 'b', revision: 1, changes: { email: 'A@CLUB.test' } };
				expect(yield* Effect.flip(ada.UpdateMember(onto))).toEqual(taken('a'));
				yield* ada.UpdateMember({ id: 'a', revision: 1, changes: { email: 'new@club.test' } });
				yield* ada.UpdateMember(onto);
				const back = { id: 'a', revision: 2, changes: { email: 'a@club.test' } };
				expect(yield* Effect.flip(ada.UpdateMember(back))).toEqual(taken('b'));
				yield* ada.UpdateMember({ id: 'a', revision: 2, changes: { email: 'NEW@club.test' } });
				yield* ada.UpdateMember({ id: 'a', revision: 3, changes: { name: 'Again' } });
			})
		));

	test('an archived member keeps its value, a deleted one frees it', () =>
		run(
			Effect.gen(function* () {
				const { ada } = yield* open as typeof inMemory;
				yield* ada.CreateMember({ id: 'a', name: 'A', email: 'a@club.test' });
				yield* ada.ArchiveMember({ id: 'a' });
				const next = { id: 'b', name: 'B', email: 'a@club.test' };
				expect(yield* Effect.flip(ada.CreateMember(next))).toEqual(taken('a', { archived: true }));
				yield* ada.RestoreMember({ id: 'a' });
				yield* ada.ArchiveMember({ id: 'a' });
				yield* ada.DeleteMember({ id: 'a' });
				yield* ada.CreateMember(next);
			})
		));

	test('a person who may not see the member learns that the value is taken and nothing else', () =>
		run(
			Effect.gen(function* () {
				const { ada, gil } = yield* open as typeof inMemory;
				yield* ada.CreateMember({ id: 'a', name: 'A', email: 'a@club.test', hidden: true });
				yield* ada.ArchiveMember({ id: 'a' });
				const refused = yield* Effect.flip(
					gil.CreateMember({ id: 'b', name: 'B', email: 'a@club.test' })
				);
				expect(JSON.parse(JSON.stringify(refused))).toEqual({
					_tag: 'RecordTaken',
					field: 'email',
					id: ''
				});
			})
		));

	test('a number is taken within its team, whichever of the two a person changes', () =>
		run(
			Effect.gen(function* () {
				const { ada, gil, Members } = yield* open as typeof inMemory;
				yield* ada.CreateMember({ id: 'a', name: 'A', number: 7, team: 'red' });
				yield* ada.CreateMember({ id: 'b', name: 'B', number: 7, team: 'blue' });
				yield* ada.CreateMember({ id: 'c', name: 'C', number: 7 });
				yield* ada.CreateMember({ id: 'd', name: 'D', number: 7 });
				const alone = ada.UpdateMember({ id: 'b', revision: 1, changes: { team: 'red' } });
				expect(yield* Effect.flip(alone)).toMatchObject({
					_tag: 'RecordUnfit',
					problems: [{ fields: ['number', 'team'] }]
				});
				const record = { id: 'b', revision: 1, name: 'B', number: 7, team: 'blue' };
				const action = Members.update as unknown as Admin.AnyAction;
				const sent = Admin.inputOf(action, {
					record: record as never,
					typed: { team: 'red' } as never,
					newId: ''
				});
				const input = Result.getOrThrow(sent) as Parameters<typeof ada.UpdateMember>[0];
				expect(input).toEqual({ id: 'b', revision: 1, changes: { number: 7, team: 'red' } });
				const refused = yield* Effect.flip(ada.UpdateMember(input));
				expect(refused).toMatchObject({ _tag: 'RecordTaken', field: 'number', within: ['team'] });
				expect(Admin.refusalText(action, refused as never).text).toBe(
					'This number is taken in this team.'
				);
				const closed = { id: 'e', name: 'E', number: 7, team: 'red' };
				expect(yield* Effect.flip(gil.CreateMember(closed))).toMatchObject({ _tag: 'FieldClosed' });
			})
		));

	test('a command of the project is held to it as well', () =>
		run(
			Effect.gen(function* () {
				const { ada, emailOf } = yield* open as typeof inMemory;
				yield* ada.CreateMember({ id: 'a', name: 'A', email: 'a@club.test' });
				yield* ada.CreateMember({ id: 'b', name: 'B' });
				yield* ada.CreateMember({ id: 'c', name: 'C' });
				expect(yield* Effect.flip(ada.MoveMember({ id: 'b', email: 'a@club.test' }))).toEqual(
					taken('a')
				);
				yield* ada.MoveMember({ id: 'b', email: 'b@club.test' });
				expect(
					yield* Effect.flip(ada.CreateMember({ id: 'd', name: 'D', email: 'b@club.test' }))
				).toEqual(taken('b'));
				expect((yield* Effect.exit(ada.GuessMember({ id: 'c' })))._tag).toBe('Failure');
				expect(yield* emailOf('c')).toBe('');
			})
		));
});
