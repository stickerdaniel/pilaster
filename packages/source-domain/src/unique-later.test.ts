import * as Clock from 'effect/Clock';
import * as Deferred from 'effect/Deferred';
import type * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Fiber from 'effect/Fiber';
import * as Schema from 'effect/Schema';
import * as Scope from 'effect/Scope';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { clubOn, openMembers } from './testing/members.ts';
import { startPostgres } from './testing/postgres.ts';
import { makeTime } from './testing/time.ts';
import { MaySeeShelves, Records } from './testing/workshop.ts';

const databases = Scope.makeUnsafe();
let postgres: Effect.Success<typeof startPostgres>;
beforeAll(async () => {
	postgres = await Effect.runPromise(Effect.provideService(startPostgres, Scope.Scope, databases));
}, 60_000);
afterAll(() => Effect.runPromise(Scope.close(databases, Exit.void)));

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));
const taken = (id: string, more: object = {}) =>
	expect.objectContaining({ _tag: 'RecordTaken', field: 'email', id, ...more });

const X = 'x@club.test';

const servedBefore = Effect.fnUntraced(function* (emails: Readonly<Record<string, string>>) {
	const serve = yield* clubOn(postgres);
	const { ada, stop } = yield* serve({ isUnique: false });
	for (const [id, email] of Object.entries(emails)) {
		const { commits } = yield* ada.CreateMember({ id, name: id, email });
		yield* ada.MemberCount({ search: '', filters: {} }, { atLeast: commits });
	}
	yield* stop;
	return serve;
});

describe('switched on later', () => {
	test('two that share a value stay, can be edited, and nobody else gets the value', () =>
		run(
			Effect.gen(function* () {
				const serve = yield* servedBefore({ a: 'X@club.test', b: X });
				const { ada } = yield* serve();
				const next = { id: 'c', name: 'C', email: X };
				expect(yield* Effect.flip(ada.CreateMember(next))).toEqual(taken('a'));
				yield* ada.UpdateMember({ id: 'b', revision: 1, changes: { name: 'Bea', email: X } });
				yield* ada.UpdateMember({ id: 'b', revision: 2, changes: { email: 'b@club.test' } });
				yield* ada.ArchiveMember({ id: 'a' });
				yield* ada.RestoreMember({ id: 'a' });
				yield* ada.UpdateMember({ id: 'a', revision: 3, changes: { email: '' } });
				yield* ada.CreateMember(next);
			})
		));

	test.each([
		['an ideographic space around it', '\u3000wide@club.test\u3000'],
		['a thin space behind it', 'thin@club.test\u2009'],
		['a space that breaks no line', '\u00A0still@club.test'],
		['a space as the 120th character', `${'a'.repeat(119)} tail`],
		['a space as the 256th character', `${'a'.repeat(255)} tail`],
		['400 characters', 'b'.repeat(400)],
		['a letter and its dots apart', 'jo\u0308rg@club.test']
	])('a value from before with %s is found', (_, email) =>
		run(
			Effect.gen(function* () {
				const serve = yield* servedBefore({ before: email });
				const { ada } = yield* serve();
				const typed = email.trim().normalize('NFC').toUpperCase();
				expect(
					yield* Effect.flip(ada.CreateMember({ id: 'next', name: 'N', email: typed }))
				).toEqual(taken('before'));
			})
		)
	);

	test('while the table fills again, a value is held or waits, and the rest can be changed', () =>
		run(
			Effect.gen(function* () {
				const serve = yield* servedBefore({ old: X });
				const between = yield* serve();
				yield* between.ada.CreateMember({ id: 'new', name: 'N', email: 'new@club.test' });
				yield* between.stop;
				const isOpen = yield* Deferred.make<void>();
				const { ada } = yield* serve({
					version: 1,
					hold: (_, method) => (method === 'bfPush' ? Deferred.await(isOpen) : Effect.void)
				});
				const next = { id: 'next', name: 'N', email: X };
				expect(yield* Effect.flip(ada.CreateMember(next))).toEqual(
					taken('', { reason: 'filling' })
				);
				expect(yield* Effect.flip(ada.CreateMember({ ...next, email: 'new@club.test' }))).toEqual(
					taken('new')
				);
				yield* ada.UpdateMember({ id: 'old', revision: 1, changes: { name: 'Older' } });
				yield* ada.CreateMember({ id: 'none', name: 'None' });
				yield* Deferred.succeed(isOpen, undefined);
				const refused = yield* Effect.flip(ada.CreateMember(next)).pipe(
					Effect.repeat({ until: (end) => !('reason' in end) })
				);
				expect(refused).toEqual(taken('old'));
			})
		));
});

describe('brought', () => {
	test('a row with a taken value is left out, and a brought value is held', () =>
		run(
			Effect.gen(function* () {
				const { ada, here, MemberRecord, recordOf, claimed } = yield* openMembers();
				yield* ada.CreateMember({ id: 'there', name: 'T', email: 'there@club.test' });
				const rows = [
					{ id: 'one', name: 'One', email: 'one@club.test', createdAt: 1 },
					{ id: 'two', name: 'Two', email: 'ONE@club.test', createdAt: 2 },
					{ id: 'three', name: 'Three', email: 'there@club.test', number: 3, createdAt: 3 },
					{ id: 'four', name: 'Four', createdAt: 4 }
				];
				const bring = here(MemberRecord.bring(rows, { commandId: 'move' }));
				const text = 'Member one has this value, and no two may have the same.';
				expect(yield* bring).toMatchObject({
					brought: 2,
					left: [
						{ id: 'two', problems: [{ fields: ['email'], text }] },
						{ id: 'three', problems: [{ fields: ['email'] }] }
					]
				});
				expect(yield* bring).toMatchObject({ brought: 0, left: [{ id: 'two' }, { id: 'three' }] });
				expect(yield* recordOf('two')).toBe(null);
				expect(yield* claimed('one@club.test')).toMatchObject({ turn: 1, by: ['one'] });
				yield* ada.CreateMember({ id: 'five', name: 'F', number: 3 });
				expect(
					yield* Effect.flip(ada.CreateMember({ id: 'six', name: 'S', email: 'one@club.test' }))
				).toEqual(taken('one'));
			})
		));

	const row = { id: 'brought', name: 'B', email: X, createdAt: 1 };
	const typed = { id: 'typed', name: 'T', email: X };
	const beside = Effect.fnUntraced(function* (late: Duration.Input, behind: number) {
		const time = yield* makeTime;
		return yield* Effect.gen(function* () {
			const serve = yield* clubOn(postgres);
			const reached = yield* Deferred.make<void>();
			const isOpen = yield* Deferred.make<void>();
			const { ada, here, MemberRecord, holdersOf } = yield* serve({
				hold: (object, method) =>
					method === 'importEvents' && object.endsWith('.MemberAggregate/brought')
						? Effect.andThen(Deferred.succeed(reached, undefined), Deferred.await(isOpen))
						: Effect.void
			});
			const slow: Clock.Clock = {
				...time.clock,
				currentTimeMillisUnsafe: () => time.now() - behind,
				currentTimeMillis: Effect.sync(() => time.now() - behind)
			};
			const bringing = yield* here(MemberRecord.bring([row], { commandId: 'move' })).pipe(
				Effect.provideService(Clock.Clock, slow),
				Effect.forkChild
			);
			yield* Deferred.await(reached);
			yield* time.jump(late);
			const person = yield* Effect.result(ada.CreateMember(typed));
			yield* Deferred.succeed(isOpen, undefined);
			const { brought } = yield* Fiber.join(bringing);
			const holders = yield* holdersOf(X, ['brought', 'typed']);
			return { person: person._tag, brought, holders };
		}).pipe(Effect.provideService(Clock.Clock, time.clock));
	});

	test.each([
		['a second', '1 second', 0],
		['61 seconds', '61 seconds', 0],
		['59 minutes', '59 minutes', 0],
		['a moment by a script whose clock is 2 minutes behind', '0 seconds', 120_000]
	] as const)('a value that a script holds for %s is refused to a person', (_, late, behind) =>
		run(
			Effect.gen(function* () {
				expect(yield* beside(late, behind)).toEqual({
					person: 'Failure',
					brought: 1,
					holders: ['brought']
				});
			})
		)
	);

	test('a value whose script stopped halfway is free after an hour', () =>
		run(
			Effect.gen(function* () {
				const time = yield* makeTime;
				yield* Effect.gen(function* () {
					const serve = yield* clubOn(postgres);
					const reached = yield* Deferred.make<void>();
					const { ada, here, MemberRecord, holdersOf } = yield* serve({
						hold: (object, method) =>
							method === 'importEvents' && object.endsWith('.MemberAggregate/brought')
								? Effect.andThen(Deferred.succeed(reached, undefined), Effect.never)
								: Effect.void
					});
					const bringing = yield* Effect.forkChild(
						here(MemberRecord.bring([row], { commandId: 'move' }))
					);
					yield* Deferred.await(reached);
					yield* Fiber.interrupt(bringing);
					expect(yield* Effect.flip(ada.CreateMember(typed))).toEqual(taken(''));
					yield* time.jump('61 minutes');
					yield* ada.CreateMember(typed);
					expect(yield* holdersOf(X, ['brought', 'typed'])).toEqual(['typed']);
				}).pipe(Effect.provideService(Clock.Clock, time.clock));
			})
		));
});

test('an import and a run over many leave out each record whose value is taken', () =>
	run(
		Effect.gen(function* () {
			const { ada, ended, holdersOf } = yield* openMembers();
			yield* ada.CreateMember({ id: 'there', name: 'T', email: 'there@club.test' });
			const values = [
				{ name: 'One', email: 'one@club.test' },
				{ name: 'Two', email: 'One@club.test' },
				{ name: 'Three', email: 'there@club.test' }
			];
			const checked = yield* ada.PilasterImportCheck({
				of: 'Members',
				rows: values.map((each, at) => ({
					line: at + 2,
					id: null,
					own: `row-${at + 2}`,
					values: each,
					names: {},
					unread: []
				}))
			});
			const id = 'import-members';
			yield* ada.MemberImport({
				id,
				file: 'members.csv',
				columns: ['Name', 'Email'],
				rows: 3,
				parts: 1,
				existing: 'change'
			});
			yield* ada.PilasterImportRows({
				id,
				part: 0,
				rows: checked.map(({ line, id, revision, met }, at) => ({
					line,
					id,
					revision,
					met,
					values: values[at] as never,
					cells: [],
					reason: null
				}))
			});
			yield* ended(id);
			const { rows } = yield* ada.PilasterImportLeft({ id, after: null });
			expect(rows.map(({ line, reason }) => [line, reason])).toEqual([
				[3, 'This email is taken.'],
				[4, 'This email is taken.']
			]);
			const many = ['p', 'q', 'r'];
			for (const each of many) yield* ada.CreateMember({ id: each, name: each });
			yield* ada.MoveMemberOnMany({ id: 'move', chosen: { ids: many }, email: X });
			yield* ended('move');
			expect(yield* holdersOf(X, many)).toHaveLength(1);
		})
	));

test.each(['Member', 'Visitor'])('the reply of a %s names its record and no claim', (name) =>
	run(
		Effect.gen(function* () {
			const { ada, Members } = yield* openMembers({ name });
			const reply = yield* ada.CreateMember({ id: 'a', name: 'A', email: X });
			const sent = Schema.encodeUnknownSync(Members.create.command.rpc.successSchema as never)(
				reply
			);
			expect(sent).toMatchObject({
				stream: `${name}/a`,
				version: 1,
				commits: [{ stream: `${name}/a`, version: 1 }]
			});
			expect(JSON.stringify(sent)).not.toContain('Taken');
		})
	)
);

const Person = Schema.Struct({
	id: Schema.String,
	email: Schema.String,
	born: Schema.String.annotate({ admin: { kind: 'date' } }),
	seenAt: Schema.NullOr(Schema.Int).annotate({ admin: { kind: 'dateTime' } }),
	isActive: Schema.Boolean,
	tags: Schema.Array(Schema.String)
});
test.each([
	['emial', 'which is no field of the record'],
	['id', 'the id of a record is unique already'],
	['born', 'only a text, a number, a choice or a reference can be unique'],
	['seenAt', 'only a text, a number, a choice or a reference can be unique'],
	['isActive', 'only a text, a number, a choice or a reference can be unique'],
	['tags', 'only a text, a number, a choice or a reference can be unique']
])('unique with %s is refused at the start', (field, why) => {
	expect(() =>
		Records.Aggregate('Person', {
			schema: Person,
			right: MaySeeShelves,
			unique: [field as 'email']
		})
	).toThrow(why);
});
