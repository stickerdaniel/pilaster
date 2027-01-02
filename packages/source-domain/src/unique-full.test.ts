import * as Clock from 'effect/Clock';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Fiber from 'effect/Fiber';
import * as Latch from 'effect/Latch';
import * as Logger from 'effect/Logger';
import * as Schedule from 'effect/Schedule';
import * as Scope from 'effect/Scope';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import type { Journal } from './store.ts';
import { endingBefore } from './testing/ending.ts';
import { eventually } from './testing/erasing.ts';
import { writingTo } from './testing/log.ts';
import {
	clubOn,
	refusedOnceFull,
	SORTS,
	startImport,
	type Jump,
	type OpenMembers
} from './testing/members.ts';
import { rowsBehind, storeWith } from './testing/store.ts';
import { startPostgres } from './testing/postgres.ts';
import { makeTime } from './testing/time.ts';

const databases = Scope.makeUnsafe();
let postgres: Effect.Success<typeof startPostgres>;
beforeAll(async () => {
	postgres = await Effect.runPromise(Effect.provideService(startPostgres, Scope.Scope, databases));
}, 120_000);
afterAll(() => Effect.runPromise(Scope.close(databases, Exit.void)));

const X = 'x@club.test';
const next = { id: 'next', name: 'Next', email: X };
const free = { ...next, email: 'free@club.test' };
const FILLING = expect.objectContaining({ _tag: 'RecordTaken', id: '', reason: 'filling' });
const takenBy = (id: string) =>
	expect.objectContaining({ _tag: 'RecordTaken', field: 'email', id });

const timed = <A, E>(scenario: (jump: Jump) => Effect.Effect<A, E, Scope.Scope>) =>
	Effect.gen(function* () {
		const time = yield* makeTime;
		return yield* Effect.provideService(scenario(time.jump), Clock.Clock, time.clock);
	}).pipe(Effect.scoped, Effect.runPromise);

const neverFilled = (_: string, method: string) =>
	method.startsWith('bf') ? Effect.never : Effect.void;

const withoutJournal = storeWith(() => ({ journalOf: () => Effect.undefined }));

const unreadable =
	(read: Journal['events']): Journal['events'] =>
	(ids) =>
		Effect.map(read(ids), (events) =>
			events.map((each) => ({ ...each, event: { _tag: each.event._tag } }))
		);
const withUnreadable = storeWith(({ journalOf }) => ({
	journalOf: (aggregate) =>
		Effect.map(
			journalOf(aggregate),
			(journal) => journal && { ...journal, events: unreadable(journal.events) }
		)
}));

describe.concurrent.each(SORTS.filter(({ crew }) => crew === null))(
	'a table that fills again, $label',
	(sort) => {
		const filledBefore = Effect.fnUntraced(function* () {
			const serve = yield* clubOn(postgres, sort);
			const before = yield* serve({ isUnique: false });
			const { commits } = yield* before.ada.CreateMember({ ...next, id: 'old' });
			yield* before.ada.MemberCount({ search: '', filters: {} }, { atLeast: commits });
			yield* before.stop;
			return serve;
		});
		const refused = Effect.fnUntraced(function* (
			{ ada }: Parameters<typeof refusedOnceFull>[0],
			jump: Jump
		) {
			const person = yield* Effect.forkChild(Effect.flip(ada.CreateMember(next)));
			yield* Effect.sleep('200 millis');
			expect(person.pollUnsafe()).toBeUndefined();
			yield* jump('5 seconds');
			expect(yield* Effect.timeout(Fiber.join(person), '10 seconds')).toEqual(FILLING);
		});

		test.each([
			['a higher version', { version: 1 }],
			['a higher version and a new name', { version: 1, listName: 'People' }],
			['a new name', { listName: 'People' }]
		])('with %s, a value waits for the rows and then stays with its member', (_, release) =>
			timed((jump) =>
				Effect.gen(function* () {
					const serve = yield* filledBefore();
					const rows = Latch.makeUnsafe(false);
					const club = yield* serve({ ...release, isEarly: true, storeOver: rowsBehind(rows) });
					yield* refused(club, jump);
					yield* club.ada.UpdateMember({ id: 'old', revision: 1, changes: { name: 'Older' } });
					expect(yield* Effect.flip(club.ada.CreateMember(next))).toEqual(FILLING);
					yield* Latch.open(rows);
					expect(yield* refusedOnceFull(club, next)).toEqual(takenBy('old'));
					yield* club.ada.CreateMember(free);
				})
			)
		);

		test('a list that needs ten minutes for its rows takes new values then', () =>
			timed((jump) =>
				Effect.gen(function* () {
					const serve = yield* filledBefore();
					const rows = Latch.makeUnsafe(false);
					const club = yield* serve({ version: 1, isEarly: true, storeOver: rowsBehind(rows) });
					yield* refused(club, jump);
					yield* jump('10 minutes');
					yield* Effect.sleep('200 millis');
					expect(yield* Effect.flip(club.ada.CreateMember(next))).toEqual(FILLING);
					yield* Latch.open(rows);
					expect(yield* refusedOnceFull(club, next)).toEqual(takenBy('old'));
					yield* club.ada.CreateMember(free);
				})
			));

		const sentWhileFilling = Effect.fnUntraced(function* (club: OpenMembers) {
			const checked = yield* startImport(club, 'import-members', [
				{ name: 'One', email: 'one@club.test' },
				{ name: 'Two', email: 'two@club.test' }
			]);
			yield* club.ada.MoveMemberOnMany({
				id: 'many',
				chosen: { ids: ['old'] },
				email: 'a@club.test'
			});
			return checked.map(({ reason }) => reason);
		});
		const standOf = ({ ada }: OpenMembers, id: string) =>
			Effect.map(ada.PilasterRunAnswer({ id }), ({ stands }) => stands);
		const bothWork = (club: OpenMembers) =>
			Effect.forEach(['import-members', 'many'], (id) =>
				eventually(standOf(club, id), ({ _tag }) => _tag !== 'Waiting')
			);
		const NOTHING_DONE = [
			{ _tag: 'Working', done: 0 },
			{ _tag: 'Working', done: 0 }
		];

		test('an import and a run over many wait for the rows, and leave out no record', () =>
			timed((jump) =>
				Effect.gen(function* () {
					const serve = yield* filledBefore();
					const rows = Latch.makeUnsafe(false);
					const lines: string[] = [];
					const club = yield* serve({
						version: 1,
						isEarly: true,
						storeOver: rowsBehind(rows)
					}).pipe(Effect.provide(Logger.layer([writingTo(lines)])));
					yield* refused(club, jump);
					yield* jump('11 minutes');
					expect(yield* sentWhileFilling(club)).toEqual([null, null]);
					yield* bothWork(club);
					yield* Effect.sleep('3 seconds');
					expect(yield* bothWork(club)).toMatchObject(NOTHING_DONE);
					yield* Latch.open(rows);
					expect(yield* club.ended('import-members')).toMatchObject({ done: 2, leftOut: [] });
					expect(yield* club.ended('many')).toMatchObject({ done: 1, leftOut: [] });
					expect(lines.filter((line) => line.includes(' died'))).toEqual([]);
				})
			));

		test('an import and a run over many end with the reason when nobody can fill the list', () =>
			timed((jump) =>
				Effect.gen(function* () {
					const serve = yield* filledBefore();
					const club = yield* serve({ version: 1, isEarly: true, storeOver: withoutJournal });
					yield* refused(club, jump);
					yield* sentWhileFilling(club);
					expect(yield* bothWork(club)).toMatchObject(NOTHING_DONE);
					yield* jump('5 minutes');
					const text = `The list of ${sort.name.toLowerCase()}s is still being filled. Try again in a few minutes.`;
					expect(yield* club.ended('import-members')).toMatchObject({
						done: 0,
						leftOut: [{ text: `Email: ${text}`, count: 2 }]
					});
					expect(yield* club.ended('many')).toMatchObject({
						done: 0,
						leftOut: [{ text, count: 1 }]
					});
				})
			));

		test('a person who may not set the field reads so at once while the list fills', () =>
			timed(() =>
				Effect.gen(function* () {
					const serve = yield* filledBefore();
					const { ada, gil } = yield* serve({
						version: 1,
						isEarly: true,
						storeOver: rowsBehind(Latch.makeUnsafe(false))
					});
					yield* ada.CreateMember({ id: 'plain', name: 'Plain' });
					yield* ada.UpdateMember({ id: 'plain', revision: 1, changes: { name: 'Plainer' } });
					const refusalOf = <A, E>(sent: Effect.Effect<A, E>) =>
						Effect.timeout(Effect.flip(sent), '3 seconds');
					const closed = expect.objectContaining({ _tag: 'FieldClosed', field: 'number' });
					const created = gil.CreateMember({ id: 'gil', name: 'Gil', number: 7 });
					expect(yield* refusalOf(created)).toEqual(closed);
					const changed = gil.UpdateMember({ id: 'plain', revision: 2, changes: { number: 7 } });
					expect(yield* refusalOf(changed)).toEqual(closed);
				})
			));

		test('a server that stops before the last rows leaves the value with its member', () =>
			timed((jump) =>
				Effect.gen(function* () {
					const serve = yield* filledBefore();
					const ending = endingBefore(1);
					const before = yield* serve({
						version: 1,
						isEarly: true,
						ending,
						storeOver: rowsBehind(Latch.makeUnsafe(false))
					});
					yield* refused(before, jump);
					yield* ending.begin;
					yield* Effect.raceFirst(
						ending.ended,
						Effect.exit(before.ada.CreateCrew({ id: 'red', name: 'Red' }))
					);
					expect(ending.isOff()).toBe(true);
					yield* Effect.forkDetach(before.stop);

					const after = yield* serve({ version: 1, isEarly: true });
					expect(yield* refusedOnceFull(after, next)).toEqual(takenBy('old'));
					yield* after.ada.CreateMember(free);
				})
			));

		test('a table from before the option counts as full at once', () =>
			timed(() =>
				Effect.gen(function* () {
					const serve = yield* filledBefore();
					const club = yield* serve({ isEarly: true });
					expect(yield* Effect.flip(club.ada.CreateMember(next))).toEqual(takenBy('old'));
				})
			));

		test.each([0, 1])('a new database with version %i takes the first value at once', (version) =>
			timed(() =>
				Effect.gen(function* () {
					const serve = yield* clubOn(postgres, sort);
					const club = yield* serve({ version, isEarly: true });
					yield* Effect.timeout(club.ada.CreateMember(next), '3 seconds');
				})
			)
		);

		test.each([
			['an older server without the option', { isUnique: false }],
			['an older server with the option', {}],
			['a newer server without the option', { version: 2, isUnique: false }],
			['a newer server with the option', { version: 2 }]
		])('a member that %s saves in between keeps its value', (_, release) =>
			timed((jump) =>
				Effect.gen(function* () {
					const serve = yield* filledBefore();
					const first = yield* serve({
						version: 1,
						isEarly: true,
						storeOver: rowsBehind(Latch.makeUnsafe(false))
					});
					yield* refused(first, jump);
					yield* first.stop;
					const between = yield* serve(release);
					const late = { id: 'late', name: 'Late', email: 'late@club.test' };
					yield* between.ada.CreateMember(late);
					yield* between.ada.CreateMember({ ...late, id: 'gone', email: 'gone@club.test' });
					yield* between.ada.UpdateMember({
						id: 'gone',
						revision: 1,
						changes: { email: 'moved@club.test' }
					});
					yield* between.stop;

					const again = yield* serve({ version: 1, isEarly: true });
					expect(yield* refusedOnceFull(again, next)).toEqual(takenBy('old'));
					for (const [id, email] of [
						['late', 'late@club.test'],
						['gone', 'moved@club.test']
					] as const)
						expect(yield* Effect.flip(again.ada.CreateMember({ ...next, email }))).toEqual(
							takenBy(id)
						);
					yield* again.ada.CreateMember({ ...next, email: 'gone@club.test' });
				})
			)
		);

		test('the full table of a version counts for no higher one', () =>
			timed((jump) =>
				Effect.gen(function* () {
					const serve = yield* filledBefore();
					const before = yield* serve({ version: 1, isEarly: true });
					expect(yield* refusedOnceFull(before, next)).toEqual(takenBy('old'));
					yield* before.stop;
					const rows = Latch.makeUnsafe(false);
					const after = yield* serve({ version: 2, isEarly: true, storeOver: rowsBehind(rows) });
					yield* refused(after, jump);
				})
			));

		const givenUp = (lines: readonly string[], jump: Jump) =>
			Effect.repeat(jump('1 minute'), {
				until: () => lines.some((line) => line.includes('nobody can save a new value in email')),
				schedule: Schedule.spaced('100 millis')
			}).pipe(Effect.timeout('2 hours'));

		test('a list that the server gave up on opens once the saved events are there', () =>
			timed((jump) =>
				Effect.gen(function* () {
					const serve = yield* filledBefore();
					const lines: string[] = [];
					let isThere = false;
					const club = yield* serve({
						version: 1,
						isEarly: true,
						storeOver: storeWith(({ journalOf }) => ({
							journalOf: (aggregate) =>
								Effect.suspend(() => (isThere ? journalOf(aggregate) : Effect.undefined))
						}))
					}).pipe(Effect.provide(Logger.layer([writingTo(lines)])));
					yield* refused(club, jump);
					yield* givenUp(lines, jump);
					isThere = true;
					expect(yield* refusedOnceFull(club, next)).toEqual(takenBy('old'));
					yield* club.ada.CreateMember(free);
				})
			));

		test.each([
			['a server that cannot find the saved events', { storeOver: withoutJournal }],
			['a record that the schema cannot read', { storeOver: withUnreadable, hold: neverFilled }]
		])('with %s, nobody gets a new value, and the log says what is missing', (_, seams) =>
			timed((jump) =>
				Effect.gen(function* () {
					const serve = yield* filledBefore();
					const lines: string[] = [];
					const club = yield* serve({
						version: 1,
						isEarly: true,
						...seams
					}).pipe(Effect.provide(Logger.layer([writingTo(lines)])));
					yield* refused(club, jump);
					yield* givenUp(lines, jump);
					expect(yield* Effect.flip(club.ada.CreateMember(next))).toEqual(FILLING);
					yield* club.ada.UpdateMember({ id: 'old', revision: 1, changes: { name: 'Older' } });
				})
			)
		);
	}
);
