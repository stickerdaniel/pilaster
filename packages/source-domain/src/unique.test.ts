import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Layer from 'effect/Layer';
import * as Scope from 'effect/Scope';
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from 'vitest';
import { clubOn, openMembers, SORTS, withCrew, type OpenMembers } from './testing/members.ts';
import { startPostgres } from './testing/postgres.ts';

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

const databases = Scope.makeUnsafe();
let postgres: Effect.Success<typeof startPostgres>;
beforeAll(async () => {
	postgres = await Effect.runPromise(Effect.provideService(startPostgres, Scope.Scope, databases));
}, 120_000);
afterAll(() => Effect.runPromise(Scope.close(databases, Exit.void)));

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));
const taken = (id: string, more: object = {}) =>
	expect.objectContaining({ _tag: 'RecordTaken', field: 'email', id, ...more });

const X = 'x@club.test';
const Y = 'y@club.test';
const IN_CREW = [['number', 'crewId']] as const;
type Open = Effect.Effect<OpenMembers, unknown, Scope.Scope>;
const places = [
	{
		where: 'in memory',
		open: openMembers() as Open,
		crewThere: () => Effect.void,
		holding: (email: string) => ({ email })
	},
	...SORTS.map((sort) => ({
		where: `on Postgres, ${sort.label}`,
		open: Effect.suspend(() => Effect.flatMap(clubOn(postgres, sort), (serve) => serve())) as Open,
		...withCrew(sort)
	}))
];

describe.each(places)('a unique email $where', ({ open, crewThere, holding }) => {
	const opened = Effect.tap(open, crewThere);
	const a = { id: 'a', name: 'A', ...holding(X) };
	const b = { id: 'b', name: 'B', ...holding(X) };
	const changing = (id: string, revision: number, email: string) => ({
		id,
		revision,
		changes: holding(email)
	});

	test('two creates at the same moment leave one member', () =>
		run(
			Effect.gen(function* () {
				const { ada, bo, holdersOf } = yield* opened;
				between.run = () => bo.CreateMember(b);
				const sent = ada.CreateMember({ ...a, email: 'X@club.test ' });
				expect(yield* Effect.flip(sent)).toEqual(taken(''));
				expect(yield* holdersOf(X, ['a', 'b'])).toEqual(['b']);
				expect(yield* Effect.flip(sent)).toEqual(taken('b'));
			})
		));

	test('a value that comes back while another create is under way stays with its member', () =>
		run(
			Effect.gen(function* () {
				const { ada, holdersOf } = yield* opened;
				yield* ada.CreateMember(a);
				yield* ada.UpdateMember(changing('a', 1, Y));
				between.run = () => ada.UpdateMember(changing('a', 2, X));
				expect(yield* Effect.flip(ada.CreateMember(b))).toEqual(taken(''));
				expect(yield* holdersOf(X, ['a', 'b'])).toEqual(['a']);
			})
		));

	test('a change onto a taken value is refused, a value given up is free at once', () =>
		run(
			Effect.gen(function* () {
				const { ada } = yield* opened;
				yield* ada.CreateMember(a);
				yield* ada.CreateMember({ ...b, email: Y });
				expect(yield* Effect.flip(ada.UpdateMember(changing('b', 1, 'X@CLUB.test')))).toEqual(
					taken('a')
				);
				yield* ada.UpdateMember(changing('a', 1, 'new@club.test'));
				yield* ada.UpdateMember(changing('b', 1, X));
				expect(yield* Effect.flip(ada.UpdateMember(changing('a', 2, X)))).toEqual(taken('b'));
				yield* ada.UpdateMember(changing('a', 2, 'NEW@club.test'));
				yield* ada.UpdateMember({ id: 'a', revision: 3, changes: { name: 'Again' } });
			})
		));

	test('an archived member keeps its value, a deleted one frees it', () =>
		run(
			Effect.gen(function* () {
				const { ada } = yield* opened;
				yield* ada.CreateMember(a);
				yield* ada.ArchiveMember({ id: 'a' });
				expect(yield* Effect.flip(ada.CreateMember(b))).toEqual(taken('a', { reason: 'archived' }));
				yield* ada.RestoreMember({ id: 'a' });
				expect('reason' in (yield* Effect.flip(ada.CreateMember(b)))).toBe(false);
				yield* ada.ArchiveMember({ id: 'a' });
				yield* ada.DeleteMember({ id: 'a' });
				yield* ada.CreateMember(b);
			})
		));

	test('a command of the project is held to it as well', () =>
		run(
			Effect.gen(function* () {
				const { ada, bo, holdersOf } = yield* opened;
				yield* ada.CreateMember(a);
				yield* ada.CreateMember({ ...b, email: '' });
				expect(yield* Effect.flip(ada.MoveMember({ id: 'b', email: X }))).toEqual(taken('a'));
				between.run = () => bo.CreateMember({ id: 'c', name: 'C', ...holding(Y) });
				expect(yield* Effect.flip(ada.MoveMember({ id: 'b', email: Y }))).toEqual(taken(''));
				expect(yield* holdersOf(Y, ['b', 'c'])).toEqual(['c']);
				yield* ada.MoveMember({ id: 'b', email: 'z@club.test' });
				expect(
					yield* Effect.flip(ada.CreateMember({ id: 'd', name: 'D', ...holding('z@club.test') }))
				).toEqual(taken('b'));
			})
		));

	test('a command that changes the value without an input for it saves nothing', () =>
		run(
			Effect.gen(function* () {
				const { ada, recordOf } = yield* opened;
				yield* ada.CreateMember({ ...a, email: '' });
				expect((yield* Effect.exit(ada.GuessMember({ id: 'a' })))._tag).toBe('Failure');
				expect(yield* recordOf('a')).toMatchObject({ email: '', revision: 1 });
			})
		));
});

test('a person who may not see the member learns that the value is taken and nothing else', () =>
	run(
		Effect.gen(function* () {
			const { ada, gil } = yield* openMembers();
			yield* ada.CreateMember({ id: 'a', name: 'A', email: X, hidden: true });
			yield* ada.ArchiveMember({ id: 'a' });
			const refused = yield* Effect.flip(gil.CreateMember({ id: 'b', name: 'B', email: X }));
			expect(JSON.parse(JSON.stringify(refused))).toEqual({
				_tag: 'RecordTaken',
				field: 'email',
				id: ''
			});
		})
	));

test('a number is unique by itself, and a person who may not set it learns nothing of it', () =>
	run(
		Effect.gen(function* () {
			const { ada, gil } = yield* openMembers();
			yield* ada.CreateMember({ id: 'a', name: 'A', number: 7 });
			yield* ada.CreateMember({ id: 'b', name: 'B', number: 8 });
			yield* ada.CreateMember({ id: 'c', name: 'C' });
			yield* ada.CreateMember({ id: 'd', name: 'D' });
			const seven = { id: 'e', name: 'E', number: 7 };
			expect(yield* Effect.flip(ada.CreateMember(seven))).toMatchObject({
				_tag: 'RecordTaken',
				field: 'number',
				id: 'a'
			});
			expect(yield* Effect.flip(gil.CreateMember(seven))).toMatchObject({ _tag: 'FieldClosed' });
		})
	));

describe.each([
	{ where: 'in memory', open: openMembers({ unique: IN_CREW }) as Open },
	...['Member', 'Visitor'].map((name) => ({
		where: `on Postgres, as a ${name}`,
		open: Effect.suspend(() =>
			Effect.flatMap(clubOn(postgres, { name, unique: IN_CREW }), (serve) => serve())
		) as Open
	}))
])('a number within a crew $where', ({ open }) => {
	const opened = Effect.tap(open, ({ ada }) =>
		Effect.forEach(['red', 'blue'], (id) => ada.CreateCrew({ id, name: id }))
	);
	const member = (id: string, number: number | null, crewId: string | null) => ({
		id,
		name: id,
		number,
		crewId
	});
	const changing = (id: string, revision: number, changes: object) => ({ id, revision, changes });
	const inCrew = (id: string, more: object = {}) =>
		expect.objectContaining({
			_tag: 'RecordTaken',
			field: 'number',
			others: ['crewId'],
			id,
			...more
		});

	test('is taken in this crew and free in another one', () =>
		run(
			Effect.gen(function* () {
				const { ada } = yield* opened;
				yield* ada.CreateMember(member('a', 7, 'red'));
				expect(yield* Effect.flip(ada.CreateMember(member('b', 7, 'red')))).toEqual(inCrew('a'));
				yield* ada.CreateMember(member('b', 7, 'blue'));
				yield* ada.CreateMember(member('c', 8, 'red'));
				yield* ada.ArchiveMember({ id: 'a' });
				expect(yield* Effect.flip(ada.CreateMember(member('d', 7, 'red')))).toEqual(
					inCrew('a', { reason: 'archived' })
				);
			})
		));

	test('a change of one of the two is held to both', () =>
		run(
			Effect.gen(function* () {
				const { ada, recordOf } = yield* opened;
				yield* ada.CreateMember(member('a', 7, 'red'));
				yield* ada.CreateMember(member('b', 7, 'blue'));
				yield* ada.CreateMember(member('c', 8, 'red'));
				expect(yield* Effect.flip(ada.UpdateMember(changing('b', 1, { crewId: 'red' })))).toEqual(
					inCrew('a')
				);
				expect(yield* Effect.flip(ada.UpdateMember(changing('c', 1, { number: 7 })))).toEqual(
					inCrew('a')
				);
				yield* ada.UpdateMember(changing('a', 1, { crewId: null }));
				const { reply } = yield* ada.UpdateMember(changing('c', 1, { number: 7 }));
				expect(reply).toMatchObject({ changed: ['number'] });
				expect(yield* recordOf('c')).toMatchObject({ number: 7, crewId: 'red', revision: 2 });
				expect(yield* Effect.flip(ada.UpdateMember(changing('a', 2, { crewId: 'red' })))).toEqual(
					inCrew('c')
				);
			})
		));

	test('a member without a number or without a crew takes nothing', () =>
		run(
			Effect.gen(function* () {
				const { ada } = yield* opened;
				yield* ada.CreateMember(member('a', 7, null));
				yield* ada.CreateMember(member('b', 7, null));
				yield* ada.CreateMember(member('c', null, 'red'));
				yield* ada.CreateMember(member('d', null, 'red'));
				yield* ada.UpdateMember(changing('a', 1, { crewId: 'red' }));
				expect(yield* Effect.flip(ada.UpdateMember(changing('c', 1, { number: 7 })))).toEqual(
					inCrew('a')
				);
			})
		));

	test('a number that moves while the crew is saved leaves one member', () =>
		run(
			Effect.gen(function* () {
				const { ada, bo, recordOf } = yield* opened;
				yield* ada.CreateMember(member('a', 7, 'red'));
				yield* ada.CreateMember(member('b', 8, 'blue'));
				between.run = () => bo.UpdateMember(changing('b', 1, { number: 7 }));
				expect(
					yield* Effect.flip(ada.UpdateMember(changing('b', 1, { crewId: 'red' })))
				).toMatchObject({
					_tag: 'ChangedMeanwhile',
					changes: [{ field: 'number', by: 'Bo', revision: 2 }]
				});
				expect(yield* recordOf('b')).toMatchObject({ number: 7, crewId: 'blue' });
				expect(yield* Effect.flip(ada.UpdateMember(changing('b', 2, { crewId: 'red' })))).toEqual(
					inCrew('a')
				);
			})
		));

	test('two who move into one crew at the same moment are not both in it', () =>
		run(
			Effect.gen(function* () {
				const { ada, bo, recordOf } = yield* opened;
				yield* ada.CreateMember(member('a', 7, null));
				yield* ada.CreateMember(member('b', 7, 'blue'));
				between.run = () => bo.UpdateMember(changing('b', 1, { crewId: 'red' }));
				expect(yield* Effect.flip(ada.UpdateMember(changing('a', 1, { crewId: 'red' })))).toEqual(
					inCrew('')
				);
				expect(yield* recordOf('a')).toMatchObject({ crewId: null, revision: 1 });
				expect(yield* recordOf('b')).toMatchObject({ crewId: 'red', revision: 2 });
			})
		));

	test('a command of the project takes both, or it saves nothing', () =>
		run(
			Effect.gen(function* () {
				const { ada, recordOf } = yield* opened;
				yield* ada.CreateMember(member('a', 7, 'red'));
				yield* ada.CreateMember(member('b', 8, 'blue'));
				const seated = { id: 'b', number: 7, crewId: 'red' };
				expect(yield* Effect.flip(ada.SeatMember(seated))).toEqual(inCrew('a'));
				yield* ada.SeatMember({ ...seated, number: 9 });
				expect(yield* Effect.flip(ada.CreateMember(member('c', 9, 'red')))).toEqual(inCrew('b'));
				expect((yield* Effect.exit(ada.JoinMember({ id: 'b', crewId: 'blue' })))._tag).toBe(
					'Failure'
				);
				expect(yield* recordOf('b')).toMatchObject({ crewId: 'red', revision: 2 });
			})
		));
});

test('a person who may not set the number moves a member to another crew', () =>
	run(
		Effect.gen(function* () {
			const { ada, gil, recordOf } = yield* openMembers({ unique: IN_CREW });
			yield* ada.CreateCrew({ id: 'red', name: 'Red' });
			yield* ada.CreateMember({ id: 'a', name: 'A', number: 7, crewId: 'red' });
			yield* ada.CreateMember({ id: 'b', name: 'B', number: 7 });
			yield* ada.CreateMember({ id: 'c', name: 'C', number: 8 });
			yield* gil.UpdateMember({ id: 'c', revision: 1, changes: { crewId: 'red' } });
			expect(yield* recordOf('c')).toMatchObject({ number: 8, crewId: 'red' });
			const moved = { id: 'b', revision: 1, changes: { crewId: 'red' } };
			expect(yield* Effect.flip(gil.UpdateMember(moved))).toMatchObject({
				_tag: 'RecordTaken',
				field: 'number',
				id: 'a'
			});
			const both = { ...moved, changes: { crewId: 'red', number: 9 } };
			expect(yield* Effect.flip(gil.UpdateMember(both))).toMatchObject({ _tag: 'FieldClosed' });
		})
	));

test('a person who may not open the member reads the conflict at the crew that they sent', () =>
	run(
		Effect.gen(function* () {
			const { ada, pia, recordOf } = yield* openMembers({ unique: IN_CREW });
			yield* ada.CreateCrew({ id: 'red', name: 'Red' });
			yield* ada.CreateMember({ id: 'a', name: 'A', number: 7 });
			between.run = () => ada.UpdateMember({ id: 'a', revision: 1, changes: { number: 8 } });
			const moved = { id: 'a', revision: 1, changes: { crewId: 'red' } };
			expect({ ...(yield* Effect.flip(pia.UpdateMember(moved))) }).toEqual({
				_tag: 'ChangedMeanwhile',
				record: {},
				changes: [{ field: 'crewId' }]
			});
			expect(yield* recordOf('a')).toMatchObject({ number: 8, crewId: null });
		})
	));
