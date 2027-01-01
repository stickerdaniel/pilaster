import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Option from 'effect/Option';
import * as Scope from 'effect/Scope';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { RecordStore } from './store.ts';
import { startPostgres } from './testing/postgres.ts';
import { openSigns } from './testing/signs.ts';

const scope = Scope.makeUnsafe();
const run = <A, E>(effect: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.provideService(effect, Scope.Scope, scope));

let postgres: Effect.Success<typeof startPostgres>;
beforeAll(async () => {
	postgres = await run(startPostgres);
}, 120_000);
afterAll(() => run(Scope.close(scope, Exit.void)));

const STORES = {
	memory: Effect.succeed(RecordStore.layerMemory),
	Postgres: Effect.suspend(() => Effect.map(postgres.emptyDatabase, ({ store }) => store))
};

const saw = {
	id: 'saw',
	title: { en: 'Saw', de: 'Säge', fr: '' },
	body: { en: '', de: '', fr: '' }
};

test('two people who change one language each keep both texts', () =>
	run(
		Effect.gen(function* () {
			const { ada, bo } = yield* openSigns();
			yield* ada.client.CreateSign(saw);
			yield* ada.client.UpdateSign({
				id: 'saw',
				revision: 1,
				changes: { title: { de: 'Handsäge' } }
			});
			const { commits: atLeast } = yield* bo.client.UpdateSign({
				id: 'saw',
				revision: 1,
				changes: { title: { fr: 'Scie' } }
			});
			yield* ada.client.SignCount({ search: '', filters: {} }, { atLeast });
			yield* ada.client.SignDetails({ id: 'saw' }, { atLeast });
			yield* ada.client.SignChanges.get('saw', { atLeast });
			const { record, history } = Option.getOrThrow(yield* ada.signs.get('saw'));
			expect(record.title).toEqual({ en: 'Saw', de: 'Handsäge', fr: 'Scie' });
			expect(history.map(({ person, changes }) => [person, changes])).toEqual([
				['Bo', [{ field: 'title.fr', before: '', after: 'Scie' }]],
				['Ada', [{ field: 'title.de', before: 'Säge', after: 'Handsäge' }]],
				['Ada', []]
			]);
		})
	));

test('of two changes in one language the second is refused with the language of the first', () =>
	run(
		Effect.gen(function* () {
			const { ada, bo } = yield* openSigns();
			yield* ada.client.CreateSign(saw);
			const change = (session: typeof ada, title: object) =>
				session.client.UpdateSign({ id: 'saw', revision: 1, changes: { title } });
			yield* change(ada, { de: 'Handsäge' });
			expect(yield* Effect.flip(change(bo, { en: 'Hand saw', de: 'Kreissäge' }))).toMatchObject({
				_tag: 'ChangedMeanwhile',
				record: { title: { en: 'Saw', de: 'Handsäge' } },
				changes: [{ field: 'title.de', by: 'Ada', revision: 2 }]
			});
		})
	));

test('a rule that closes a text closes it for the update and for an own command', () =>
	run(
		Effect.gen(function* () {
			const { ada, gil } = yield* openSigns();
			yield* ada.client.CreateSign(saw);
			const closed = { _tag: 'FieldClosed', field: 'title' };
			const update = { id: 'saw', revision: 1, changes: { title: { en: 'Axe' } } };
			expect(yield* Effect.flip(gil.client.UpdateSign(update))).toMatchObject(closed);
			const rename = { id: 'saw', title: { en: 'Axe' } };
			expect(yield* Effect.flip(gil.client.RenameSign(rename))).toMatchObject(closed);
			yield* ada.client.RenameSign(rename);
			const { commits: atLeast } = yield* ada.client.RenameSign({ id: 'saw' });
			yield* ada.client.SignDetails({ id: 'saw' }, { atLeast });
			const { record } = Option.getOrThrow(yield* ada.signs.get('saw'));
			expect(record.title).toEqual({ ...saw.title, en: 'Axe' });
		})
	));

test('a restored record has its texts in every language', () =>
	run(
		Effect.gen(function* () {
			const { ada } = yield* openSigns();
			yield* ada.client.CreateSign(saw);
			yield* ada.client.ArchiveSign({ id: 'saw' });
			const { commits: atLeast } = yield* ada.client.RestoreSign({ id: 'saw' });
			yield* ada.client.SignDetails({ id: 'saw' }, { atLeast });
			const { record } = Option.getOrThrow(yield* ada.signs.get('saw'));
			expect(record).toMatchObject({ ...saw, revision: 3, archived: false });
		})
	));

test('a person who may not read a record gets none of its languages back', () =>
	run(
		Effect.gen(function* () {
			const { ada, pia } = yield* openSigns();
			yield* ada.client.CreateSign(saw);
			const { reply } = yield* pia.client.UpdateSign({
				id: 'saw',
				revision: 1,
				changes: { title: { fr: 'Scie' } }
			});
			expect(reply).toEqual({ record: { id: 'saw', revision: 2 }, changed: ['title.fr'] });
		})
	));

const TITLES = {
	harbour: { en: 'Zebra', de: 'Aal', fr: '' },
	apple: { en: '', de: 'Apfel', fr: 'Zone' },
	mill: { en: '', de: ' ', fr: 'moulin' },
	empty: { en: '', de: '', fr: '' },
	bolt: { en: 'bolt', de: 'Schraube', fr: 'boulon' },
	blank: { en: '', de: '', fr: '' },
	crane: { en: 'crane', de: '', fr: '' }
};

test('a text in several languages is a filter, and nobody can split a count by it', () =>
	run(
		Effect.gen(function* () {
			const { ada } = yield* openSigns();
			const { commits: atLeast } = yield* ada.client.CreateSign(saw);
			const counted = { search: '', filters: { title: [{ contains: ' SÄGE' }] } } as const;
			const tally = (by: null) => ada.client.SignTally({ ...counted, by }, { atLeast });
			expect(yield* tally(null)).toMatchObject({ count: 1 });
			expect(String(yield* Effect.flip(Effect.sandbox(tally('title' as never))))).toContain(
				'at ["input"]["by"]'
			);
		})
	));

test.each(Object.entries(STORES))(
	'in %s a search finds a text in every language, and the order is the order of the shown texts',
	(_, openStore) =>
		run(
			Effect.gen(function* () {
				const { ada } = yield* openSigns(yield* openStore);
				for (const [id, title] of Object.entries(TITLES)) {
					const body = { ...saw.body, fr: `Corps ${id}` };
					const { commits: atLeast } = yield* ada.client.CreateSign({ id, title, body });
					yield* ada.client.SignCount({ search: '', filters: {} }, { atLeast });
				}
				const listed = (search: string, descending = false) =>
					Effect.gen(function* () {
						const sort = { by: 'title', descending } as const;
						const found: string[] = [];
						let after: string | null = null;
						do {
							const listing = { search, filters: {}, sort, take: 5 } as const;
							const page: {
								entries: ReadonlyArray<{ record: { id?: string } }>;
								next: string | null;
							} = yield* ada.signs.list(listing, after);
							found.push(...page.entries.map(({ record }) => record.id ?? ''));
							after = page.next;
						} while (after !== null);
						return found;
					});
				const missing = ['blank', 'empty'];
				expect(yield* listed('')).toEqual([
					'apple',
					'bolt',
					'crane',
					'mill',
					'harbour',
					...missing
				]);
				expect(yield* listed('', true)).toEqual([
					'harbour',
					'mill',
					'crane',
					'bolt',
					'apple',
					...missing.toReversed()
				]);
				expect(yield* listed('AAL')).toEqual(['harbour']);
				expect(yield* listed('boul')).toEqual(['bolt']);
				expect(yield* listed('corps mill')).toEqual(['mill']);
				expect(yield* listed('zebra aal')).toEqual(['harbour']);
				expect(yield* listed('zebra zone')).toEqual([]);
			})
		)
);
