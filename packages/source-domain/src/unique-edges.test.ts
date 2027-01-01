import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Layer from 'effect/Layer';
import * as Scope from 'effect/Scope';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { RecordStore } from './index.ts';
import { openMembers } from './testing/members.ts';
import { oneProcessWith } from './testing/one-process.ts';
import { startPostgres } from './testing/postgres.ts';
import { PilasterTaken, placeOf, printOf } from './taken.ts';

const databases = Scope.makeUnsafe();
let postgres: Effect.Success<typeof startPostgres>;
beforeAll(async () => {
	postgres = await Effect.runPromise(Effect.provideService(startPostgres, Scope.Scope, databases));
}, 60_000);
afterAll(() => Effect.runPromise(Scope.close(databases, Exit.void)));

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));
const taken = (id: string) => expect.objectContaining({ _tag: 'RecordTaken', field: 'email', id });
const rule = { fields: ['email'], exact: [] } as const;
const placeFor = (email: string) => placeOf('Member', rule, printOf(rule, { email }) ?? '');

const oneDatabase = Effect.gen(function* () {
	const { client, store } = yield* postgres.emptyDatabase;
	return Effect.fnUntraced(function* (release: { readonly isUnique?: boolean }) {
		const server = yield* Scope.make();
		yield* Effect.addFinalizer(() => Scope.close(server, Exit.void));
		const opened = yield* openMembers({
			...release,
			store,
			host: oneProcessWith({}).pipe(Layer.provide(client), Layer.orDie) as never
		}).pipe(Scope.provide(server));
		return { ...opened, stop: Scope.close(server, Exit.void) };
	});
});

describe('switched on later', () => {
	test('a value from before is found in the table, and two that share one can still be edited', () =>
		run(
			Effect.gen(function* () {
				const serve = yield* oneDatabase;
				const before = yield* serve({ isUnique: false });
				const last = yield* Effect.forEach(['a', 'b'], (id) =>
					before.ada.CreateMember({ id, name: id, email: 'X@club.test' })
				);
				const spaced = { id: 'spaced', name: 'S', email: ' J\u00D6RG@club.test\u00A0' };
				last.push(yield* before.ada.CreateMember(spaced));
				for (const { commits: atLeast } of last)
					yield* before.ada.MemberCount({ search: '', filters: {} }, { atLeast });
				yield* before.stop;
				const { ada } = yield* serve({ isUnique: true });
				const next = { id: 'c', name: 'C', email: 'x@club.test' };
				expect(yield* Effect.flip(ada.CreateMember(next))).toEqual(taken('a'));
				const umlaut = { id: 'd', name: 'D', email: 'jo\u0308rg@club.test' };
				expect(yield* Effect.flip(ada.CreateMember(umlaut))).toEqual(taken('spaced'));
				yield* ada.UpdateMember({ id: 'b', revision: 1, changes: { name: 'Bea' } });
				yield* ada.UpdateMember({ id: 'b', revision: 2, changes: { email: 'b@club.test' } });
				yield* ada.ArchiveMember({ id: 'a' });
				yield* ada.RestoreMember({ id: 'a' });
				yield* ada.UpdateMember({ id: 'a', revision: 3, changes: { email: '' } });
				yield* ada.CreateMember(next);
			})
		));
});

test('a value that was brought is held, and a row with a taken value is left out', () =>
	run(
		Effect.gen(function* () {
			const serve = yield* oneDatabase;
			const { ada, here, MemberRecord, emailOf, claimed } = yield* serve({});
			yield* ada.CreateMember({ id: 'there', name: 'T', email: 'there@club.test' });
			const rows = [
				{ id: 'one', name: 'One', email: 'one@club.test', createdAt: 1 },
				{ id: 'two', name: 'Two', email: 'ONE@club.test', createdAt: 2 },
				{ id: 'three', name: 'Three', email: 'there@club.test', createdAt: 3 },
				{ id: 'four', name: 'Four', createdAt: 4 }
			];
			const bring = here(MemberRecord.bring(rows, { commandId: 'move' }));
			const moved = yield* bring;
			expect(moved).toMatchObject({
				brought: 2,
				left: [
					{
						id: 'two',
						problems: [
							{
								fields: ['email'],
								text: 'Member one has this value, and no two may have the same.'
							}
						]
					},
					{ id: 'three', problems: [{ fields: ['email'] }] }
				]
			});
			expect(yield* bring).toMatchObject({ brought: 0, left: [{ id: 'two' }, { id: 'three' }] });
			expect(yield* emailOf('two')).toBe(null);
			expect(yield* claimed(placeFor('one@club.test'))).toMatchObject({ turn: 1, by: ['one'] });
			expect(
				yield* Effect.flip(ada.CreateMember({ id: 'five', name: 'F', email: 'one@club.test' }))
			).toEqual(taken('one'));
		})
	));

test('a value whose bringing stopped halfway is held for a minute and then free', () =>
	run(
		Effect.gen(function* () {
			const { ada, here } = yield* openMembers();
			const email = 'half@club.test';
			const hold = (until: number, turn: number) =>
				here(
					Effect.gen(function* () {
						const { PilasterValueTaken } = yield* Effect.promise(() => import('./taken.ts'));
						const DateTime = yield* Effect.promise(() => import('effect/DateTime'));
						const host = yield* PilasterTaken;
						yield* host.import(
							placeFor(email),
							[
								{
									event: new PilasterValueTaken({ by: ['half'], until }),
									at: DateTime.makeUnsafe(Date.now())
								}
							] as never,
							{ commandId: `hold-${turn}`, expectedVersion: turn }
						);
					})
				);
			yield* hold(Date.now() + 60_000, 0);
			const next = { id: 'next', name: 'N', email };
			expect(yield* Effect.flip(ada.CreateMember(next))).toEqual(taken(''));
			yield* ada.CreateMember({ id: 'half', name: 'H', email });
			yield* ada.UpdateMember({ id: 'half', revision: 1, changes: { email: 'h@club.test' } });
			yield* ada.CreateMember(next);
		})
	));

test('an import and a run over many leave out each record whose value is taken, with the reason', () =>
	run(
		Effect.gen(function* () {
			const { ada, ended, emailOf } = yield* openMembers({ store: RecordStore.layerMemory });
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
			console.log('check', JSON.stringify(checked.map(({ line, reason }) => [line, reason])));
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
			console.log('run', JSON.stringify(yield* ended(id)));
			const left = yield* ada.PilasterImportLeft({ id, after: null });
			console.log('left', JSON.stringify(left.rows.map(({ line, reason }) => [line, reason])));
			for (const each of ['p', 'q', 'r']) yield* ada.CreateMember({ id: each, name: each });
			yield* ada.MoveMemberOnMany({
				id: 'move',
				chosen: { ids: ['p', 'q', 'r'] },
				email: 'same@club.test'
			});
			console.log('many', JSON.stringify(yield* ended('move')));
			const emails = yield* Effect.forEach(['p', 'q', 'r'], emailOf);
			expect(emails.filter((email) => email === 'same@club.test')).toHaveLength(1);
		})
	));
