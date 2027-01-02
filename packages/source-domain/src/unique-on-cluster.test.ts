import { RunnerHost } from '@alchemy.run/effect-cluster/Host';
import { PgClient } from '@effect/sql-pg';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Logger from 'effect/Logger';
import * as Scope from 'effect/Scope';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { writingTo } from './testing/log.ts';
import { openMembers } from './testing/members.ts';
import { startPostgres, tablesIn } from './testing/postgres.ts';
import { makeRunner } from './testing/runner.ts';

const X = 'x@club.test';

const lines: string[] = [];
const openCluster = Effect.gen(function* () {
	const { url } = yield* startPostgres;
	const { host, join } = makeRunner(url);
	const club = yield* openMembers({
		store: tablesIn(PgClient.layer({ url })),
		host,
		isEarly: true
	}).pipe(
		Effect.provideService(RunnerHost, { host: () => Effect.void }),
		Effect.provide(Logger.layer([writingTo(lines)]))
	);
	return { club, cluster: yield* join };
});

const scope = Scope.makeUnsafe();
let opened: Effect.Success<typeof openCluster>;
beforeAll(async () => {
	opened = await Effect.runPromise(Effect.provideService(openCluster, Scope.Scope, scope));
}, 120_000);
afterAll(() => Effect.runPromise(Scope.close(scope, Exit.void)));

const onRunner = <A, E>(scenario: (club: typeof opened.club) => Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(Effect.provideContext(scenario(opened.club), opened.cluster)));

test('a run on a runner leaves out the members whose value is taken', () =>
	onRunner(({ ada, here, ended, holdersOf, MemberRecord }) =>
		Effect.gen(function* () {
			const old = { id: 'old', name: 'Old', email: 'old@club.test', number: null, crewId: null };
			yield* here(
				Effect.flatMap(MemberRecord, (records) =>
					records.import(
						'old',
						[
							new MemberRecord.Created({
								record: { ...old, hidden: false, revision: 1, archived: false },
								by: { id: 'ada', name: 'Ada' }
							})
						],
						{ commandId: 'before', expectedVersion: 0 }
					)
				)
			);
			const ids = ['a', 'b', 'c'];
			for (const id of ids) {
				const { commits } = yield* ada.CreateMember({ id, name: id });
				yield* ada.MemberDetails({ id }, { atLeast: commits });
			}
			yield* ada.MoveMemberOnMany({ id: 'early', chosen: { ids }, email: 'old@club.test' });
			expect(yield* ended('early')).toMatchObject({
				done: 0,
				leftOut: [{ text: 'This email is taken.', count: 3 }]
			});
			yield* ada.MoveMemberOnMany({ id: 'move', chosen: { ids }, email: X });
			expect(yield* ended('move')).toMatchObject({
				done: 1,
				leftOut: [{ text: 'This email is taken.', count: 2 }]
			});
			expect(yield* holdersOf(X, ids)).toHaveLength(1);
			expect(lines).toEqual([]);
		})
	));

test('a run on a runner restores members with a crew', () =>
	onRunner(({ ada, ended, recordOf }) =>
		Effect.gen(function* () {
			yield* ada.CreateCrew({ id: 'blue', name: 'Blue' });
			yield* ada.CreateMember({ id: 'away', name: 'Away', crewId: 'blue' });
			const { commits } = yield* ada.ArchiveMember({ id: 'away' });
			yield* ada.MemberDetails({ id: 'away' }, { atLeast: commits });
			yield* ada.RestoreMemberOnMany({ id: 'back', chosen: { ids: ['away'] } });
			expect(yield* ended('back')).toMatchObject({ done: 1, leftOut: [] });
			expect(yield* recordOf('away')).toMatchObject({ archived: false, crewId: 'blue' });
		})
	));

test('an import on a runner brings a member with a crew and leaves out a taken value', () =>
	onRunner(({ ada, ended, recordOf }) =>
		Effect.gen(function* () {
			yield* ada.CreateCrew({ id: 'red', name: 'Red' });
			yield* ada.CreateMember({ id: 'there', name: 'There', email: 'there@club.test' });
			const id = 'import-crew';
			const columns = ['Name', 'Email', 'Crew'];
			const row = { revision: null, met: [], cells: [], reason: null };
			yield* ada.MemberImport({
				id,
				file: 'members.csv',
				columns,
				rows: 2,
				parts: 1,
				existing: 'change'
			});
			yield* ada.PilasterImportRows({
				id,
				part: 0,
				rows: [
					{
						...row,
						line: 2,
						id: 'one',
						values: { name: 'One', email: 'a@club.test', crewId: 'red' }
					},
					{
						...row,
						line: 3,
						id: 'two',
						values: { name: 'Two', email: 'there@club.test', crewId: 'red' }
					}
				] as never
			});
			yield* ended(id);
			const { rows } = yield* ada.PilasterImportLeft({ id, after: null });
			expect(rows.map(({ line, reason }) => [line, reason])).toEqual([
				[3, 'Email: This email is taken.']
			]);
			expect(yield* recordOf('one')).toMatchObject({ email: 'a@club.test', crewId: 'red' });
			expect(yield* recordOf('two')).toBeNull();
		})
	));
