import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Schema from 'effect/Schema';
import * as Scope from 'effect/Scope';
import { afterAll, beforeAll, expect, test } from 'vitest';
import * as Admin from '#repo/core/internal';
import { FieldClosed, RecordMissing, RecordTaken, snapshotOf } from './index.ts';
import { placesIn, solesOf } from './taken.ts';
import { clubOn, openMembers } from './testing/members.ts';
import { startPostgres } from './testing/postgres.ts';
import { MaySeeShelves, Records, SignedIn } from './testing/workshop.ts';

const databases = Scope.makeUnsafe();
let postgres: Effect.Success<typeof startPostgres>;
beforeAll(async () => {
	postgres = await Effect.runPromise(Effect.provideService(startPostgres, Scope.Scope, databases));
}, 120_000);
afterAll(() => Effect.runPromise(Scope.close(databases, Exit.void)));

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

const unique = [['number', 'crewId']] as const;
const inCrew = (id: string) =>
	expect.objectContaining({ _tag: 'RecordTaken', field: 'number', others: ['crewId'], id });
const moving = (id: string, crewId: string) => ({ id, revision: 1, changes: { crewId } });

const servedBefore = Effect.fnUntraced(function* (
	members: Readonly<Record<string, { readonly number: number; readonly crewId: string }>>
) {
	const serve = yield* clubOn(postgres);
	const { ada, stop } = yield* serve({ isUnique: false });
	for (const id of ['red', 'blue']) yield* ada.CreateCrew({ id, name: id });
	for (const [id, held] of Object.entries(members)) {
		const { commits } = yield* ada.CreateMember({ id, name: id, ...held });
		yield* ada.MemberCount({ search: '', filters: {} }, { atLeast: commits });
	}
	yield* stop;
	return serve;
});

test('two members who share both from before stay, and nobody joins them', () =>
	run(
		Effect.gen(function* () {
			const serve = yield* servedBefore({
				a: { number: 7, crewId: 'red' },
				b: { number: 7, crewId: 'red' },
				c: { number: 7, crewId: 'blue' }
			});
			const { ada } = yield* serve({ unique });
			expect(yield* Effect.flip(ada.UpdateMember(moving('c', 'red')))).toEqual(inCrew('a'));
			yield* ada.UpdateMember({ id: 'b', revision: 1, changes: { name: 'Bea' } });
			yield* ada.UpdateMember({ id: 'b', revision: 2, changes: { number: 8 } });
			expect(
				yield* Effect.flip(ada.CreateMember({ id: 'd', name: 'D', number: 8, crewId: 'red' }))
			).toEqual(inCrew('b'));
		})
	));

test('a brought row with both values of another one is left out', () =>
	run(
		Effect.gen(function* () {
			const { ada, here, MemberRecord } = yield* openMembers({ unique });
			for (const id of ['red', 'blue']) yield* ada.CreateCrew({ id, name: id });
			yield* ada.CreateMember({ id: 'there', name: 'T', number: 1, crewId: 'red' });
			const row = (id: string, number: number, crewId: string | null) => ({
				id,
				name: id,
				number,
				crewId,
				createdAt: 1
			});
			const rows = [
				row('one', 7, 'red'),
				row('two', 7, 'red'),
				row('three', 7, 'blue'),
				row('four', 7, null),
				row('five', 1, 'red')
			];
			const { brought, left } = yield* here(MemberRecord.bring(rows, { commandId: 'move' }));
			expect(brought).toBe(3);
			const fields = ['number', 'crewId'];
			expect(Object.fromEntries(left.map(({ id, problems }) => [id, problems]))).toEqual({
				two: [{ fields, text: 'The row one has the same values.' }],
				five: [{ fields, text: 'Member there has these values, and no two may have the same.' }]
			});
			expect(yield* Effect.flip(ada.UpdateMember(moving('three', 'red')))).toEqual(inCrew('one'));
		})
	));

test('an import with the crew alone leaves out a member whose number is taken there', () =>
	run(
		Effect.gen(function* () {
			const { ada, ended, recordOf, Members } = yield* openMembers({ unique });
			for (const id of ['red', 'blue']) yield* ada.CreateCrew({ id, name: id });
			yield* ada.CreateMember({ id: 'a', name: 'A', number: 7, crewId: 'red' });
			yield* ada.CreateMember({ id: 'b', name: 'B', number: 7 });
			const { commits } = yield* ada.CreateMember({ id: 'c', name: 'C', number: 8 });
			yield* ada.MemberCount({ search: '', filters: {} }, { atLeast: commits });
			const text = 'Number: This number is taken in this crew.';
			const values = { crewId: 'red' };
			const asked = ['b', 'c'].map((id, at) => ({ line: at + 2, id, values }));
			const checked = yield* ada.PilasterImportCheck({
				of: Members.resourceName,
				rows: asked.map((row) => ({ ...row, own: `row-${row.line}`, names: {}, unread: [] }))
			});
			expect(checked.map(({ reason }) => reason)).toEqual([text, null]);
			const id = 'import-members';
			yield* ada.MemberImport({
				id,
				file: 'members.csv',
				columns: ['ID', 'Crew'],
				rows: 2,
				parts: 1,
				existing: 'change'
			});
			yield* ada.PilasterImportRows({
				id,
				part: 0,
				rows: asked.map((row) => ({
					...row,
					revision: 1,
					met: [row.id],
					cells: [],
					reason: null
				}))
			});
			yield* ended(id);
			const { rows } = yield* ada.PilasterImportLeft({ id, after: null });
			expect(rows.map(({ line, reason }) => [line, reason])).toEqual([[2, text]]);
			expect(yield* recordOf('b')).toMatchObject({ crewId: null, revision: 1 });
			expect(yield* recordOf('c')).toMatchObject({ number: 8, crewId: 'red' });
		})
	));

test('nobody sends along which values the server reads', () =>
	run(
		Effect.gen(function* () {
			const { ada, recordOf } = yield* openMembers({ unique });
			yield* ada.CreateCrew({ id: 'red', name: 'Red' });
			yield* ada.CreateMember({ id: 'a', name: 'A', number: 7, crewId: 'red' });
			yield* ada.CreateMember({ id: 'b', name: 'B', number: 7 });
			const sent = yield* Effect.exit(
				ada.UpdateMember({ ...moving('b', 'red'), places: [] } as never)
			);
			expect(String(Exit.isFailure(sent) && sent.cause)).toContain('places');
			expect(yield* recordOf('b')).toMatchObject({ crewId: null, revision: 1 });
		})
	));

const Player = Schema.Struct({
	id: Schema.String,
	firstName: Schema.String,
	lastName: Schema.String,
	clubId: Schema.NullOr(Schema.String.pipe(Admin.refersTo((): Admin.RecordSchema => Player))),
	season: Schema.Int.annotate({ title: 'Year' }),
	born: Schema.String.annotate({ admin: { kind: 'date' } })
});

test('two releases that list the fields in another order read the same value', () => {
	const placeIn = (fields: readonly string[], values: object) =>
		placesIn('Player', solesOf(Player, [fields]), { ...values });
	const ada = { firstName: 'Ada', lastName: 'Bo' };
	const [place] = placeIn(['firstName', 'lastName'], ada);
	expect(place).toBeDefined();
	expect(placeIn(['lastName', 'firstName'], ada)).toEqual([place]);
	expect(placeIn(['firstName', 'lastName'], { firstName: 'Bo', lastName: 'Ada' })).not.toEqual([
		place
	]);
});

test.each([
	['season', ['clubId'], undefined, 'This year is taken in this club.'],
	['firstName', ['lastName'], undefined, 'This first name and last name are taken.'],
	[
		'firstName',
		['clubId', 'lastName'],
		undefined,
		'This first name and last name are taken in this club.'
	],
	['season', ['clubId'], 'archived', 'An archived player has this year in this club.'],
	['firstName', ['lastName'], 'archived', 'An archived player has this first name and last name.']
] as const)('%s with %s reads so: %s', (field, others, reason, text) => {
	class PlayerRecord extends Records.Aggregate('Player', {
		schema: Player,
		right: MaySeeShelves,
		unique: [[field, ...others] as ['firstName', 'lastName']]
	}) {}
	class Players extends Records.Resource('Players', {
		from: PlayerRecord,
		right: MaySeeShelves,
		title: 'lastName'
	}) {}
	const refused = new RecordTaken({ field, others, id: '', ...(reason && { reason }) });
	expect(Admin.refusalText(Players.create, refused)).toEqual({ at: [field], text });
});

test.each([
	['a field that no record has', ['firstName', 'nickname'], 'which is no field of the record'],
	['a date', ['lastName', 'born'], 'only a text, a number, a choice or a reference can be unique'],
	[
		'a field that access can hide',
		['lastName', 'season'],
		'unique of Player has lastName with season, and access can hide season. The answer would tell its value'
	]
])('a group with %s is refused at the start', (_, fields, why) => {
	expect(() =>
		Records.Aggregate('Player', {
			schema: Player,
			right: MaySeeShelves,
			access: { season: { hidden: ({ person }) => person.role === 'guest' } },
			unique: [fields as unknown as ['firstName', 'lastName']]
		})
	).toThrow(why);
});

test('a command that takes both is asked for the rejection, and one that takes one of them is not', () => {
	const commandWith = (input: Schema.Struct.Fields) => {
		class Renamed extends Domain.Event('PlayerRenamed', snapshotOf(Player)) {}
		class Rename extends Domain.Command('RenamePlayer', {
			middleware: [SignedIn, MaySeeShelves],
			input: { id: Schema.String, ...input },
			events: [Renamed],
			rejects: [RecordMissing, FieldClosed]
		}) {}
		return () =>
			Records.Aggregate('Player', {
				schema: Player,
				right: MaySeeShelves,
				commands: [Rename],
				decide: { RenamePlayer: () => ({}) },
				unique: [['firstName', 'lastName']]
			});
	};
	const { firstName, lastName } = Player.fields;
	expect(commandWith({ firstName, lastName })).toThrow(
		'RenamePlayer takes firstName and lastName, which are unique together, so it needs the rejection RecordTaken'
	);
	expect(commandWith({ firstName })).not.toThrow();
});
