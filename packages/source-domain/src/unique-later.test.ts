import * as Clock from 'effect/Clock';
import * as Deferred from 'effect/Deferred';
import type * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Fiber from 'effect/Fiber';
import * as Latch from 'effect/Latch';
import * as Schema from 'effect/Schema';
import * as Scope from 'effect/Scope';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { clubOn, openMembers, refusedOnceFull, startImport } from './testing/members.ts';
import { rowsBehind } from './testing/store.ts';
import { placeOf } from './taken.ts';
import { startPostgres } from './testing/postgres.ts';
import { makeTime } from './testing/time.ts';
import { MaySeeShelves, Records } from './testing/workshop.ts';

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

const gate = Effect.all({ reached: Deferred.make<void>(), isOpen: Deferred.make<void>() });
const waitAt = ({ reached, isOpen }: Effect.Success<typeof gate>) =>
	Effect.andThen(Deferred.succeed(reached, undefined), Deferred.await(isOpen));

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
		['a letter and its dots apart', 'jo\u0308rg@club.test'],
		['a mark of the byte order in front', '\uFEFFmark@club.test'],
		['a red heart and 140 letters', `\u2764\uFE0F${'c'.repeat(140)}`]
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

	test.each([
		['a letter with dots and one without', 'm\u00FCller@club.test', 'muller@club.test'],
		['their 121st character', `${'a'.repeat(120)}b`, `${'a'.repeat(120)}c`]
	])('two values that differ in %s are two', (_, before, typed) =>
		run(
			Effect.gen(function* () {
				const serve = yield* servedBefore({ before });
				const { ada, holdersOf } = yield* serve();
				yield* ada.CreateMember({ id: 'next', name: 'N', email: typed });
				expect(yield* holdersOf(typed, ['before', 'next'])).toEqual(['next']);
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
				const rows = Latch.makeUnsafe(false);
				const club = yield* serve({ version: 1, isEarly: true, storeOver: rowsBehind(rows) });
				const { ada } = club;
				const next = { id: 'next', name: 'N', email: X };
				expect(yield* Effect.flip(ada.CreateMember(next))).toEqual(
					taken('', { reason: 'filling' })
				);
				expect(yield* Effect.flip(ada.CreateMember({ ...next, email: 'new@club.test' }))).toEqual(
					taken('new')
				);
				yield* ada.UpdateMember({ id: 'old', revision: 1, changes: { name: 'Older' } });
				yield* ada.CreateMember({ id: 'none', name: 'None' });
				yield* Latch.open(rows);
				expect(yield* refusedOnceFull(club, next)).toEqual(taken('old'));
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
				const text = 'The row one has the same value.';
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

	test('a row whose twin stays out for a reason of its own reads which row that is', () =>
		run(
			Effect.gen(function* () {
				const { ada, here, MemberRecord, recordOf } = yield* openMembers();
				const rows = [
					{ id: 'one', name: 'One', email: X, crewId: 'nowhere', createdAt: 1 },
					{ id: 'two', name: 'Two', email: X, createdAt: 2 }
				];
				const { brought, left } = yield* here(MemberRecord.bring(rows, { commandId: 'move' }));
				expect(brought).toBe(0);
				expect(Object.fromEntries(left.map(({ id, problems }) => [id, problems]))).toEqual({
					one: [{ fields: ['crewId'], text: 'No crew has the ID nowhere.' }],
					two: [{ fields: ['email'], text: 'The row one has the same value.' }]
				});
				expect(yield* recordOf('one')).toBe(null);
				yield* ada.CreateMember({ id: 'typed', name: 'T', email: X });
			})
		));

	const row = { id: 'brought', name: 'B', email: X, createdAt: 1 };
	test('a script waits for a list that fills, and a taken value stays out', () =>
		run(
			Effect.gen(function* () {
				const time = yield* makeTime;
				yield* Effect.gen(function* () {
					const serve = yield* servedBefore({ old: 'old@club.test' });
					const held = Latch.makeUnsafe(false);
					const { here, MemberRecord } = yield* serve({
						version: 1,
						isEarly: true,
						storeOver: rowsBehind(held)
					});
					const rows = [row, { ...row, id: 'double', email: 'old@club.test' }];
					const bringing = yield* Effect.forkChild(
						here(MemberRecord.bring(rows, { commandId: 'move' }))
					);
					yield* Effect.sleep('200 millis');
					yield* time.jump('50 seconds');
					yield* Effect.sleep('200 millis');
					yield* Latch.open(held);
					expect(yield* Fiber.join(bringing)).toMatchObject({
						brought: 1,
						left: [{ id: 'double', problems: [{ fields: ['email'] }] }]
					});
				}).pipe(Effect.provideService(Clock.Clock, time.clock));
			})
		));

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

	test.each([
		['the person who took it keeps it', true, { brought: 0, holders: ['typed'] }],
		['it holds the value for another hour', false, { brought: 1, holders: ['brought'] }]
	] as const)('when a script wakes up after its hour, %s', (_, isTaken, wanted) =>
		run(
			Effect.gen(function* () {
				const time = yield* makeTime;
				yield* Effect.gen(function* () {
					const serve = yield* clubOn(postgres);
					const reached = yield* Deferred.make<void>();
					const isOpen = yield* Deferred.make<void>();
					const { ada, here, MemberRecord, holdersOf } = yield* serve({
						hold: (object, method) =>
							method === 'importEvents' && object.includes('/Member/number/')
								? Effect.andThen(Deferred.succeed(reached, undefined), Deferred.await(isOpen))
								: Effect.void
					});
					const bringing = yield* Effect.forkChild(
						here(MemberRecord.bring([{ ...row, number: 7 }], { commandId: 'move' }))
					);
					yield* Deferred.await(reached);
					yield* time.jump('61 minutes');
					if (isTaken) yield* ada.CreateMember(typed);
					yield* Deferred.succeed(isOpen, undefined);
					const { brought } = yield* Fiber.join(bringing);
					yield* Effect.flip(ada.CreateMember({ id: 'last', name: 'L', email: X }));
					expect({ brought, holders: yield* holdersOf(X, ['brought', 'typed', 'last']) }).toEqual(
						wanted
					);
				}).pipe(Effect.provideService(Clock.Clock, time.clock));
			})
		)
	);

	test.each([
		['the same row', 'brought', 0],
		['the same value under two IDs', 'other', 1]
	])('two scripts that bring %s at once leave one member', (_, id, leftOut) =>
		run(
			Effect.gen(function* () {
				const serve = yield* clubOn(postgres);
				const { here, MemberRecord, holdersOf, recordOf } = yield* serve();
				const ends = yield* Effect.forEach(
					[row, { ...row, id }],
					(each) => here(MemberRecord.bring([each], { commandId: 'move' })),
					{ concurrency: 2 }
				);
				expect(ends.flatMap(({ left }) => left)).toHaveLength(leftOut);
				const [holder = '', ...others] = yield* holdersOf(X, ['brought', 'other']);
				expect(others).toEqual([]);
				expect(yield* recordOf(holder)).toMatchObject({ email: X, revision: 1 });
			})
		)
	);

	test.each([
		['two values', ['email', 'number'], { email: X, number: 8 }],
		[
			'two values that each count within a crew',
			[
				['email', 'crewId'],
				['number', 'crewId']
			],
			{ email: X, number: 8, crewId: 'red' }
		]
	])('of %s a row gives the first back when a person took the second', (_, unique, next) =>
		run(
			Effect.gen(function* () {
				const serve = yield* clubOn(postgres, { unique });
				const reached = yield* Deferred.make<void>();
				const isOpen = yield* Deferred.make<void>();
				let claims = 0;
				const { ada, here, MemberRecord, holdersOf } = yield* serve({
					hold: (object, method) =>
						Effect.suspend(() => {
							if (method !== 'importEvents' || !object.includes('PilasterTaken'))
								return Effect.void;
							claims += 1;
							return claims === 2
								? Effect.andThen(Deferred.succeed(reached, undefined), Deferred.await(isOpen))
								: Effect.void;
						})
				});
				yield* ada.CreateCrew({ id: 'red', name: 'Red' });
				const brought = { ...row, number: 7, crewId: 'red' };
				const bringing = yield* Effect.forkChild(
					here(MemberRecord.bring([brought], { commandId: 'move' }))
				);
				yield* Deferred.await(reached);
				yield* ada.CreateMember({ id: 'faster', name: 'F', number: 7, crewId: 'red' });
				yield* Deferred.succeed(isOpen, undefined);
				expect(yield* Fiber.join(bringing)).toMatchObject({
					brought: 0,
					left: [{ id: 'brought', problems: [{ fields: expect.arrayContaining(['number']) }] }]
				});
				yield* ada.CreateMember({ id: 'next', name: 'N', ...next });
				expect(yield* holdersOf(X, ['brought', 'next'])).toEqual(['next']);
			})
		)
	);

	test('a row that lost a value, got it and lost it again gives the first back', () =>
		run(
			Effect.gen(function* () {
				const first = yield* gate;
				const second = yield* gate;
				const ahead = [first, second];
				const serve = yield* clubOn(postgres);
				const { ada, here, MemberRecord, holdersOf } = yield* serve({
					hold: (object, method) =>
						Effect.suspend(() => {
							const isNumber = method === 'importEvents' && object.includes('/Member/number/');
							const next = isNumber ? ahead.shift() : undefined;
							return next ? waitAt(next) : Effect.void;
						})
				});
				const bringing = yield* Effect.forkChild(
					here(MemberRecord.bring([{ ...row, number: 7 }], { commandId: 'move' }))
				);
				yield* Deferred.await(first.reached);
				yield* ada.CreateMember({ id: 'brief', name: 'B', number: 7 });
				yield* ada.UpdateMember({ id: 'brief', revision: 1, changes: { number: null } });
				yield* Deferred.succeed(first.isOpen, undefined);
				yield* Deferred.await(second.reached);
				yield* ada.CreateMember({ id: 'faster', name: 'F', number: 7 });
				yield* Deferred.succeed(second.isOpen, undefined);
				expect(yield* Fiber.join(bringing)).toMatchObject({ brought: 0, left: [{}] });
				yield* ada.CreateMember(typed);
				expect(yield* holdersOf(X, ['brought', 'typed'])).toEqual(['typed']);
			})
		));

	test('a row that the server refuses for its time gives its value back', () =>
		run(
			Effect.gen(function* () {
				const serve = yield* clubOn(postgres);
				const { ada, here, MemberRecord, holdersOf } = yield* serve();
				const time = yield* makeTime;
				yield* time.jump('10 minutes');
				const createdAt = time.now() - 300_000;
				const { left } = yield* here(
					MemberRecord.bring([{ ...row, createdAt }], { commandId: 'move' })
				).pipe(Effect.provideService(Clock.Clock, time.clock));
				expect(left).toMatchObject([{ id: 'brought', problems: [{ fields: ['createdAt'] }] }]);
				yield* ada.CreateMember(typed);
				expect(yield* holdersOf(X, ['brought', 'typed'])).toEqual(['typed']);
			})
		));

	test('a script whose row comes too early leaves the value to one that writes the row later', () =>
		run(
			Effect.gen(function* () {
				const server = yield* makeTime;
				yield* Effect.gen(function* () {
					const script = yield* makeTime;
					yield* script.jump('10 minutes');
					const write = yield* gate;
					let writes = 0;
					const serve = yield* clubOn(postgres);
					const { ada, here, MemberRecord, holdersOf } = yield* serve({
						hold: (object, method) =>
							Effect.suspend(() => {
								if (method !== 'importEvents' || !object.endsWith('.MemberAggregate/brought'))
									return Effect.void;
								writes += 1;
								return writes === 1 ? waitAt(write) : Effect.void;
							})
					});
					const early = [{ ...row, createdAt: server.now() + 300_000 }];
					const bring = here(MemberRecord.bring(early, { commandId: 'move' })).pipe(
						Effect.provideService(Clock.Clock, script.clock)
					);
					const first = yield* Effect.forkChild(bring);
					yield* Deferred.await(write.reached);
					expect(yield* bring).toMatchObject({ brought: 0, left: [{ id: 'brought' }] });
					expect(yield* Effect.flip(ada.CreateMember(typed))).toEqual(taken(''));
					yield* server.jump('6 minutes');
					yield* Deferred.succeed(write.isOpen, undefined);
					expect(yield* Fiber.join(first)).toMatchObject({ brought: 1, left: [] });
					expect(yield* holdersOf(X, ['brought', 'typed'])).toEqual(['brought']);
				}).pipe(Effect.provideService(Clock.Clock, server.clock));
			})
		));

	test('a script leaves a value to a person with the same ID whose save is halfway through', () =>
		run(
			Effect.gen(function* () {
				const claim = yield* gate;
				const commit = yield* gate;
				const serve = yield* clubOn(postgres, { name: 'Visitor' });
				const { ada, here, MemberRecord, holdersOf } = yield* serve({
					hold: (object, method) => {
						if (method === 'txCommit' && object.endsWith('/brought')) return waitAt(commit);
						return method === 'importEvents' && object.includes('/Visitor/number/')
							? waitAt(claim)
							: Effect.void;
					}
				});
				const saving = yield* Effect.forkChild(ada.CreateMember({ ...typed, id: 'brought' }));
				yield* Deferred.await(commit.reached);
				const bringing = yield* Effect.forkChild(
					here(MemberRecord.bring([{ ...row, number: 7 }], { commandId: 'move' }))
				);
				yield* Deferred.await(claim.reached);
				yield* ada.CreateMember({ id: 'faster', name: 'F', number: 7 });
				yield* Deferred.succeed(claim.isOpen, undefined);
				expect(yield* Fiber.join(bringing)).toMatchObject({ brought: 0, left: [{}] });
				expect(yield* Effect.flip(ada.CreateMember(typed))).toEqual(taken(''));
				yield* Deferred.succeed(commit.isOpen, undefined);
				yield* Fiber.join(saving);
				expect(yield* holdersOf(X, ['brought', 'typed'])).toEqual(['brought']);
			})
		));

	test('a script leaves a value to an edit of the same ID that is halfway through', () =>
		run(
			Effect.gen(function* () {
				const time = yield* makeTime;
				yield* Effect.gen(function* () {
					const [look, commit, write] = yield* Effect.all([gate, gate, gate]);
					let isEdited = false;
					let looks = 0;
					const serve = yield* clubOn(postgres, { name: 'Visitor' });
					const { ada, here, MemberRecord, holdersOf } = yield* serve({
						hold: (object, method) =>
							Effect.suspend(() => {
								if (method === 'state' && object.includes('PilasterTaken'))
									return (looks += 1) === 1 ? waitAt(look) : Effect.void;
								if (!object.endsWith('/brought')) return Effect.void;
								if (method === 'importEvents') return waitAt(write);
								return isEdited && method === 'txCommit' ? waitAt(commit) : Effect.void;
							})
					});
					const bringing = yield* Effect.forkChild(
						here(MemberRecord.bring([row], { commandId: 'move' }))
					);
					yield* Deferred.await(look.reached);
					yield* ada.CreateMember({ ...typed, id: 'brought', email: 'old@club.test' });
					isEdited = true;
					const editing = yield* Effect.forkChild(
						ada.UpdateMember({ id: 'brought', revision: 1, changes: { email: X } })
					);
					yield* Deferred.await(commit.reached);
					yield* Deferred.succeed(look.isOpen, undefined);
					yield* Deferred.await(write.reached);
					expect(yield* Effect.flip(ada.CreateMember(typed))).toEqual(taken(''));
					yield* time.jump('61 minutes');
					expect(yield* Effect.flip(ada.CreateMember(typed))).toEqual(taken(''));
					yield* Deferred.succeed(commit.isOpen, undefined);
					yield* Fiber.join(editing);
					yield* Deferred.succeed(write.isOpen, undefined);
					expect(yield* Fiber.join(bringing)).toMatchObject({ brought: 0, left: [] });
					expect(yield* holdersOf(X, ['brought', 'typed'])).toEqual(['brought']);
				}).pipe(Effect.provideService(Clock.Clock, time.clock));
			})
		));

	test('a script brings a value that the aggregate names twice', () =>
		run(
			Effect.gen(function* () {
				const serve = yield* clubOn(postgres, { unique: ['email', ['email']] });
				const { here, MemberRecord } = yield* serve();
				const { brought } = yield* here(MemberRecord.bring([row], { commandId: 'move' }));
				expect(brought).toBe(1);
			})
		));

	test.each([
		['before its first value, and the other claims both', 1],
		['between its two values, and the other claims both', 2],
		['between its two values, after the other claimed both', 4]
	])('of two scripts with one row, one loses a value %s', (_, stop) =>
		run(
			Effect.gen(function* () {
				const serve = yield* clubOn(postgres);
				const claim = yield* gate;
				const write = yield* gate;
				let claims = 0;
				const { ada, here, MemberRecord, holdersOf } = yield* serve({
					hold: (object, method) =>
						Effect.suspend(() => {
							if (method !== 'importEvents') return Effect.void;
							if (object.endsWith('.MemberAggregate/brought')) return waitAt(write);
							claims += 1;
							return claims === stop ? waitAt(claim) : Effect.void;
						})
				});
				const bring = (number: number, { reached }: typeof claim) =>
					Effect.tap(
						Effect.forkChild(here(MemberRecord.bring([{ ...row, number }], { commandId: 'move' }))),
						Deferred.await(reached)
					);
				const loses = bring(7, claim);
				const stays = bring(8, write);
				const { late, fast } = yield* Effect.all(
					stop === 4 ? { fast: stays, late: loses } : { late: loses, fast: stays }
				);
				yield* ada.CreateMember({ id: 'faster', name: 'F', number: 7 });
				yield* Deferred.succeed(claim.isOpen, undefined);
				expect(yield* Fiber.join(late)).toMatchObject({ brought: 0, left: [{ id: 'brought' }] });
				expect(yield* Effect.flip(ada.CreateMember(typed))).toEqual(taken(''));
				yield* Deferred.succeed(write.isOpen, undefined);
				expect(yield* Fiber.join(fast)).toMatchObject({ brought: 1, left: [] });
				expect(yield* holdersOf(X, ['brought', 'typed'])).toEqual(['brought']);
			})
		)
	);

	test('a script that stopped halfway goes on at once', () =>
		run(
			Effect.gen(function* () {
				const serve = yield* clubOn(postgres);
				const reached = yield* Deferred.make<void>();
				let isStopped = false;
				const { here, MemberRecord, holdersOf } = yield* serve({
					hold: (object, method) =>
						Effect.suspend(() => {
							if (isStopped || method !== 'importEvents' || !object.endsWith('/brought'))
								return Effect.void;
							isStopped = true;
							return Effect.andThen(Deferred.succeed(reached, undefined), Effect.never);
						})
				});
				const bring = here(MemberRecord.bring([row], { commandId: 'move' }));
				const first = yield* Effect.forkChild(bring);
				yield* Deferred.await(reached);
				yield* Fiber.interrupt(first);
				expect(yield* bring).toMatchObject({ brought: 1, left: [] });
				expect(yield* holdersOf(X, ['brought'])).toEqual(['brought']);
			})
		));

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
			const club = yield* openMembers();
			const { ada, ended, holdersOf } = club;
			yield* ada.CreateMember({ id: 'there', name: 'T', email: 'there@club.test' });
			const id = 'import-members';
			yield* startImport(club, id, [
				{ name: 'One', email: 'one@club.test' },
				{ name: 'Two', email: 'One@club.test' },
				{ name: 'Three', email: 'there@club.test' }
			]);
			yield* ended(id);
			const { rows } = yield* ada.PilasterImportLeft({ id, after: null });
			expect(rows.map(({ line, reason }) => [line, reason])).toEqual([
				[3, 'Email: This email is taken.'],
				[4, 'Email: This email is taken.']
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
			const { ada, Members, MoveMember } = yield* openMembers({ name });
			const replies = [
				[Members.create.command, yield* ada.CreateMember({ id: 'a', name: 'A', email: X })],
				[
					Members.update.command,
					yield* ada.UpdateMember({ id: 'a', revision: 1, changes: { email: 'b@club.test' } })
				],
				[MoveMember, yield* ada.MoveMember({ id: 'a', email: 'c@club.test' })]
			] as const;
			const stream = `${name}/a`;
			for (const [at, [command, reply]] of replies.entries()) {
				const version = at + 1;
				const sent = Schema.encodeUnknownSync(command.rpc.successSchema as Schema.Codec<unknown>)(
					reply
				);
				expect(sent).toMatchObject({ stream, version, commits: [{ stream, version }] });
				expect(JSON.stringify(sent)).not.toContain('PilasterTaken');
			}
		})
	)
);

test('two values with the same short hash are two', () =>
	run(
		Effect.gen(function* () {
			const { ada, claimed } = yield* openMembers();
			const met = new Map<string, string>();
			const alike: string[] = [];
			for (let at = 0; alike.length === 0; at += 1) {
				const email = `m${at}@club.test`;
				const place = placeOf('Member', { fields: ['email'], exact: [] }, email);
				const other = met.get(place);
				if (other) alike.push(other, email);
				met.set(place, email);
			}
			const [one = '', two = ''] = alike;
			yield* ada.CreateMember({ id: 'one', name: 'One', email: one });
			yield* ada.CreateMember({ id: 'two', name: 'Two', email: two });
			expect(yield* claimed(one)).toMatchObject({ by: ['one', 'two'] });
			for (const [id, email] of [
				['one', one],
				['two', two]
			] as const)
				expect(yield* Effect.flip(ada.CreateMember({ id: 'next', name: 'N', email }))).toEqual(
					taken(id)
				);
		})
	));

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
