import * as Deferred from 'effect/Deferred';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Fiber from 'effect/Fiber';
import * as Scope from 'effect/Scope';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { RecordStore } from './store.ts';
import { openFair } from './testing/fair.ts';
import { openMarket } from './testing/market.ts';
import { startPostgres } from './testing/postgres.ts';

const scope = Scope.makeUnsafe();
let postgres: Effect.Success<typeof startPostgres>;
beforeAll(async () => {
	postgres = await Effect.runPromise(Effect.provideService(startPostgres, Scope.Scope, scope));
}, 120_000);
afterAll(() => Effect.runPromise(Scope.close(scope, Exit.void)));

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

type Fair = Effect.Success<ReturnType<typeof openFair>>;
type Client = Fair['ada'];
type Receipt = { readonly commits: ReadonlyArray<{ stream: string; version: number }> };

const answerTo = (client: Client, term: string, only: string | null = null) =>
	client.PilasterSearch({ term, only });
const ask = (client: Client, term: string, only: string | null = null) =>
	Effect.map(answerTo(client, term, only), ({ groups, unanswered }) => ({
		groups: groups.map((group) => ({
			...group,
			hits: group.hits.map(({ id, title }) => ({ id, title }))
		})),
		unanswered
	}));
const bodyOf = (client: Client, term: string, only: string | null = null) =>
	Effect.map(answerTo(client, term, only), (answer) => JSON.stringify(answer));
const NOTHING = JSON.stringify({ groups: [], unanswered: [] });

const everything = { search: '', filters: {} } as const;
const settled = (client: Client, receipts: readonly Receipt[]) => {
	const options = { atLeast: receipts.flatMap(({ commits }) => commits) };
	return Effect.all([
		client.MakerCount(everything, options),
		client.DealCount(everything, options),
		client.LetterCount(everything, options),
		client.ReplyCount(everything, options),
		client.PosterCount(everything, options),
		client.StallCount(everything, options),
		client.VaultCount(everything, options),
		client.DrawerCount(everything, options),
		client.DraftCount(everything, options)
	]);
};

const maker = (id: string, name: string, more: { phone?: string; secret?: boolean } = {}) => ({
	id,
	name,
	phone: '',
	secret: false,
	...more
});

const hits = (...titles: ReadonlyArray<readonly [string, string | null]>) =>
	titles.map(([id, title]) => ({ id, title }));

describe.each([
	['memory', Effect.succeed(RecordStore.layerMemory)],
	['Postgres', Effect.suspend(() => Effect.map(postgres.emptyDatabase, ({ store }) => store))]
] as const)('one search in %s', (_, store) => {
	const open = Effect.flatMap(store, openFair);

	test('finds records of each resource, counts them all, and puts a title that begins with the term first', () =>
		run(
			Effect.gen(function* () {
				const { ada } = yield* open;
				yield* settled(ada, [
					yield* ada.CreateMaker(maker('m1', 'Ash and Oak')),
					yield* ada.CreateMaker(maker('m2', 'Big Oak')),
					yield* ada.CreateMaker(maker('m3', 'oakwood')),
					yield* ada.CreateMaker(maker('m4', 'Cold Oak')),
					yield* ada.CreateMaker(maker('m5', 'Oak & Sons')),
					yield* ada.CreateMaker(maker('m6', 'Birch')),
					yield* ada.CreatePoster({ id: 'p1', title: { en: 'Spring', de: 'Eiche und Oak' } }),
					yield* ada.CreatePoster({ id: 'p2', title: { en: 'Summer', de: 'Oakfest' } }),
					yield* ada.CreateVault({ id: 'v1', name: 'Under the oak' })
				]);
				expect(yield* ask(ada, '  OAK ')).toEqual({
					groups: [
						{
							resource: 'Makers',
							count: 5,
							hits: hits(['m5', 'Oak & Sons'], ['m3', 'oakwood'], ['m1', 'Ash and Oak'])
						},
						{ resource: 'Posters', count: 2, hits: hits(['p2', 'Summer'], ['p1', 'Spring']) },
						{ resource: 'Vaults', count: 1, hits: hits(['v1', 'Under the oak']) }
					],
					unanswered: []
				});
				expect(yield* bodyOf(ada, 'willow')).toBe(NOTHING);
			})
		));

	test('a picker offers the record first whose whole name a person typed', () =>
		run(
			Effect.gen(function* () {
				const { ada } = yield* open;
				yield* settled(ada, [
					yield* ada.CreateMaker(maker('m1', 'Müller Nook')),
					yield* ada.CreateMaker(maker('m2', 'Muller Nook')),
					yield* ada.CreateMaker(maker('m3', 'Abbey Muller Nook')),
					yield* ada.CreateDeal({ id: 'd1', makerId: 'm1', note: '' })
				]);
				for (const [search, first] of [
					['Muller Nook', 'm2'],
					[' muller nook ', 'm2'],
					['Müller Nook', 'm1'],
					['MÜLLER NOOK', 'm1']
				] as const) {
					const { entries } = yield* ada.DealChoices({ field: 'makerId', search });
					expect(entries.map(({ id }) => id)).toEqual([first, 'm3', first === 'm1' ? 'm2' : 'm1']);
				}
			})
		));

	test('a whole name stands first also when 50 other names hold its words and sort before it', () =>
		run(
			Effect.gen(function* () {
				const { ada } = yield* open;
				const others = Array.from({ length: 51 }, (_, at) => maker(`o${at}`, `Inn ${at} Nook Oak`));
				yield* settled(ada, [
					...(yield* Effect.forEach(others, (each) => ada.CreateMaker(each))),
					yield* ada.CreateMaker(maker('m1', 'Oak Nöok')),
					yield* ada.CreateMaker(maker('m2', 'Oak Nook')),
					yield* ada.CreateDeal({ id: 'd1', makerId: 'm1', note: '' })
				]);
				for (const [search, first] of [
					['oak nook', 'Oak Nook'],
					['oak nöok', 'Oak Nöok'],
					['nook oak', 'Inn 0 Nook Oak']
				] as const) {
					const { entries } = yield* ada.DealChoices({ field: 'makerId', search });
					expect(entries[0]?.label).toBe(first);
					expect(entries).toHaveLength(50);
				}
			})
		));

	test('words in any order and field find a record, in the search, a list and a picker', () =>
		run(
			Effect.gen(function* () {
				const { ada } = yield* open;
				yield* settled(ada, [
					yield* ada.CreateMaker(maker('m1', 'Ann Oak', { phone: '555-0101' })),
					yield* ada.CreateMaker(maker('m2', 'Bo Oak Ann', { phone: '555-0202' })),
					yield* ada.CreateMaker(maker('m3', 'Oak Annex')),
					yield* ada.CreateMaker(maker('m4', 'Big Oak Annex')),
					yield* ada.CreateMaker(maker('m5', 'Oak')),
					yield* ada.CreateDeal({ id: 'd1', makerId: 'm1', note: 'spring sale' }),
					yield* ada.CreateDeal({ id: 'd2', makerId: 'm5', note: 'winter' })
				]);
				expect((yield* ask(ada, 'oak ann', 'Makers')).groups).toEqual([
					{
						resource: 'Makers',
						count: 4,
						hits: hits(['m3', 'Oak Annex'], ['m4', 'Big Oak Annex'], ['m2', 'Bo Oak Ann'])
					}
				]);
				expect((yield* ask(ada, '0101 oak', 'Makers')).groups).toMatchObject([
					{ count: 1, hits: [{ id: 'm1' }] }
				]);
				expect((yield* ask(ada, 'sale oak spring ann')).groups).toMatchObject([
					{ resource: 'Deals', count: 1, hits: [{ id: 'd1' }] }
				]);
				const listed = { sort: { by: 'id', descending: false }, after: null, take: 25 } as const;
				const page = yield* ada.MakerPage({ ...everything, search: 'oak ann', ...listed });
				expect(page.entries.map(({ record }) => record.id)).toEqual(['m1', 'm2', 'm3', 'm4']);
				expect(yield* ada.DealCount({ search: 'ann winter', filters: {} })).toBe(0);
				expect(yield* ada.DealCount({ search: 'spring ann', filters: {} })).toBe(1);
				const picked = yield* ada.DealChoices({ field: 'makerId', search: 'oak bo' });
				expect(picked.entries.map(({ label }) => label)).toEqual(['Bo Oak Ann']);
				const phones = yield* ada.DealChoices({ field: 'makerId', search: 'oak 0101' });
				expect(phones.entries).toEqual([]);
			})
		));

	test('a word of a value or a record out of sight finds nothing beside a word in sight', () =>
		run(
			Effect.gen(function* () {
				const { ada, gil } = yield* open;
				yield* settled(ada, [
					yield* ada.CreateMaker(maker('m1', 'Oak Works', { phone: '555-0101' })),
					yield* ada.CreateMaker(maker('m2', 'Oak Vault', { secret: true })),
					yield* ada.CreateDeal({ id: 'd1', makerId: 'm1', note: 'spring' }),
					yield* ada.CreateDeal({ id: 'd2', makerId: 'm2', note: 'spring' }),
					yield* ada.CreateLetter({ id: 'l1', subject: 'Sale', place: 'Harbour', sealed: false }),
					yield* ada.CreateReply({ id: 'r1', letterId: 'l1' })
				]);
				for (const [term, only] of [
					['oak 0101', 'Makers'],
					['vault oak', 'Makers'],
					['spring vault', 'Deals'],
					['harbour sale', 'Letters']
				] as const) {
					expect((yield* ask(ada, term, only)).groups).toMatchObject([{ count: 1 }]);
					expect(yield* bodyOf(gil, term, only)).toBe(NOTHING);
				}
				expect(yield* ada.DealCount({ search: 'spring vault', filters: {} })).toBe(1);
				expect(yield* gil.DealCount({ search: 'spring vault', filters: {} })).toBe(0);
				expect((yield* ask(gil, 'spring oak', 'Deals')).groups).toEqual([
					{ resource: 'Deals', count: 1, hits: hits(['d1', 'Oak Works']) }
				]);
				const choice = { field: 'makerId', search: 'vault oak' } as const;
				expect((yield* ada.DealChoices(choice)).entries).toHaveLength(1);
				expect((yield* gil.DealChoices(choice)).entries).toEqual([]);
			})
		));

	test('a resource with a lens is one group, with the records inside and outside of the lens', () =>
		run(
			Effect.gen(function* () {
				const { ada } = yield* open;
				yield* settled(ada, [
					yield* ada.CreateMaker(maker('m1', 'Elm Works', { secret: true })),
					yield* ada.CreateMaker(maker('m2', 'Elm Yard'))
				]);
				expect((yield* ask(ada, 'elm')).groups).toEqual([
					{ resource: 'Makers', count: 2, hits: hits(['m1', 'Elm Works'], ['m2', 'Elm Yard']) }
				]);
			})
		));

	test('a related record names a hit, and one out of sight neither finds nor names it', () =>
		run(
			Effect.gen(function* () {
				const { ada, gil } = yield* open;
				yield* settled(ada, [
					yield* ada.CreateMaker(maker('m1', 'North Elm')),
					yield* ada.CreateMaker(maker('m2', 'Elm Works')),
					yield* ada.CreateMaker(maker('m3', 'Elm Heist', { secret: true })),
					yield* ada.CreateDeal({ id: 'd1', makerId: 'm1', note: 'spring' }),
					yield* ada.CreateDeal({ id: 'd2', makerId: 'm2', note: '' }),
					yield* ada.CreateDeal({ id: 'd3', makerId: 'm3', note: 'spring' })
				]);
				const found = (yield* ask(ada, 'elm', 'Deals')).groups;
				expect(found).toMatchObject([{ count: 3 }]);
				expect(found[0]?.hits.at(-1)).toEqual({ id: 'd1', title: 'North Elm' });
				expect((yield* ask(gil, 'elm', 'Deals')).groups).toEqual([
					{ resource: 'Deals', count: 2, hits: hits(['d2', 'Elm Works'], ['d1', 'North Elm']) }
				]);
				expect((yield* ask(gil, 'spring')).groups).toEqual([
					{ resource: 'Deals', count: 2, hits: hits(['d1', 'North Elm'], ['d3', null]) }
				]);
				expect(yield* bodyOf(gil, 'heist')).toBe(NOTHING);
			})
		));

	test('a hit tells its short columns with the names of related records, and no value that is hidden', () =>
		run(
			Effect.gen(function* () {
				const { ada, gil } = yield* open;
				const letter = { id: 'l1', subject: 'Oak sale', place: 'Harbour', sealed: true };
				yield* settled(ada, [
					yield* ada.CreateMaker(maker('m1', 'Oak Works', { phone: '555-0101' })),
					yield* ada.CreateMaker(maker('m2', 'Oak Vault', { secret: true })),
					yield* ada.CreateDeal({ id: 'd1', makerId: 'm1', note: 'oak planks' }),
					yield* ada.CreateDeal({ id: 'd2', makerId: 'm2', note: 'oak beams' }),
					yield* ada.CreateLetter(letter)
				]);
				const told = (client: Client, only: string, term = 'oak') =>
					Effect.map(answerTo(client, term, only), ({ groups }) =>
						groups.flatMap(({ hits }) => hits.map(({ record, labels }) => ({ record, labels })))
					);
				expect(yield* told(ada, 'Makers')).toContainEqual({
					record: { phone: '555-0101' },
					labels: {}
				});
				expect(yield* told(gil, 'Makers')).toEqual([{ record: {}, labels: {} }]);
				expect(yield* told(gil, 'Deals', 'beams')).toEqual([
					{ record: { note: 'oak beams' }, labels: {} }
				]);
				expect(yield* bodyOf(gil, 'beams')).not.toMatch(/Vault|m2/);
				expect(yield* told(gil, 'Letters', 'harbour')).toEqual([
					{ record: { place: 'Harbour' }, labels: {} }
				]);
				expect(yield* bodyOf(gil, 'harbour')).not.toContain('sale');
			})
		));

	test('a hit with several related records leaves out each one out of sight, as a row does', () =>
		run(
			Effect.gen(function* () {
				const { ada, gil } = yield* open;
				yield* settled(ada, [
					yield* ada.CreateMaker(maker('m1', 'Oak Works')),
					yield* ada.CreateMaker(maker('m2', 'Oak Vault', { secret: true })),
					yield* ada.CreateStall({ id: 's1', name: 'Pier', makerIds: ['m1', 'm2'] })
				]);
				const told = (client: Client) =>
					Effect.map(answerTo(client, 'pier'), ({ groups }) =>
						groups.flatMap(({ hits }) => hits.map(({ record }) => record))
					);
				expect(yield* told(ada)).toEqual([{ makerIds: ['m1', 'm2'] }]);
				expect(yield* told(gil)).toEqual([{ makerIds: ['m1'] }]);
				expect(yield* bodyOf(gil, 'pier')).not.toMatch(/Vault|m2/);
			})
		));

	test('a relation is searched without a read of the related records that no hit names', () =>
		run(
			Effect.gen(function* () {
				const { ada, loaded } = yield* open;
				const makers = Array.from({ length: 30 }, (_, at) => maker(`m${at}`, `Elm ${at}`));
				yield* settled(ada, [
					...(yield* Effect.forEach(makers, (each) => ada.CreateMaker(each))),
					yield* ada.CreateDeal({ id: 'd1', makerId: 'm7', note: '' })
				]);
				loaded.length = 0;
				expect((yield* ask(ada, 'elm', 'Deals')).groups).toEqual([
					{ resource: 'Deals', count: 1, hits: hits(['d1', 'Elm 7']) }
				]);
				expect(yield* ada.DealCount({ search: 'elm', filters: {} })).toBe(1);
				expect(loaded).toHaveLength(1);
			})
		));

	test('the answer is the same for what a person may not know and for what does not exist', () =>
		run(
			Effect.gen(function* () {
				const { ada, gil, kim, pia } = yield* open;
				const archived = [
					yield* ada.CreateMaker(maker('old', 'Quarry Past')),
					yield* ada.ArchiveMaker({ id: 'old' })
				];
				yield* settled(ada, [
					...archived,
					yield* ada.CreateMaker(maker('open', 'Quarry One', { phone: '555-0101' })),
					yield* ada.CreateMaker(maker('veiled', 'Quarry Two', { secret: true })),
					yield* ada.CreateVault({ id: 'v1', name: 'Vault of gold' }),
					yield* ada.CreateDrawer({ id: 'w1', name: 'Drawer of maps' }),
					yield* ada.CreateDraft({ id: 'r1', name: 'Rough plan' })
				]);
				expect((yield* ask(ada, 'quarry')).groups).toMatchObject([{ count: 2 }]);
				expect(yield* bodyOf(gil, 'quarry')).toBe(
					JSON.stringify({
						groups: [
							{
								resource: 'Makers',
								count: 1,
								hits: [{ id: 'open', title: 'Quarry One', record: {}, labels: {} }]
							}
						],
						unanswered: []
					})
				);
				expect((yield* ask(ada, '555-01')).groups).toMatchObject([{ count: 1 }]);
				expect(yield* bodyOf(gil, '555-01')).toBe(NOTHING);
				expect(yield* bodyOf(ada, 'past')).toBe(NOTHING);
				expect(yield* bodyOf(gil, 'quarry two')).toBe(NOTHING);
				expect((yield* ask(gil, 'vault')).groups).toMatchObject([{ resource: 'Vaults' }]);
				expect((yield* ask(gil, 'drawer')).groups).toMatchObject([{ resource: 'Drawers' }]);
				for (const only of [null, 'Vaults', 'Drawers', 'Drafts', 'Nowhere'])
					for (const term of ['vault', 'drawer', 'rough'])
						expect(yield* bodyOf(pia, term, only)).toBe(NOTHING);
				expect(yield* bodyOf(kim, 'quarry')).toBe(NOTHING);
				expect(yield* bodyOf(ada, 'rough')).toBe(NOTHING);
			})
		));

	test('a title that may be hidden is not searched and does not sort, and a hidden one is not told', () =>
		run(
			Effect.gen(function* () {
				const { ada, gil } = yield* open;
				const letter = (id: string, subject: string, sealed: boolean) => ({
					id,
					subject,
					place: 'Harbour',
					sealed
				});
				yield* settled(ada, [
					yield* ada.CreateLetter(letter('l1', 'Zinc', false)),
					yield* ada.CreateLetter(letter('l2', 'Harbour sale', true)),
					yield* ada.CreateLetter(letter('l3', 'Amber', false)),
					yield* ada.CreateReply({ id: 'r1', letterId: 'l2' }),
					yield* ada.CreateReply({ id: 'r2', letterId: 'l1' })
				]);
				expect((yield* ask(ada, 'harbour sale', 'Replies')).groups).toEqual([
					{ resource: 'Replies', count: 1, hits: hits(['r1', 'Harbour sale']) }
				]);
				expect((yield* ask(ada, 'harbour', 'Letters')).groups[0]?.hits).toEqual(
					hits(['l2', 'Harbour sale'], ['l3', 'Amber'], ['l1', 'Zinc'])
				);
				expect(yield* ask(gil, 'harbour')).toEqual({
					groups: [
						{
							resource: 'Letters',
							count: 3,
							hits: hits(['l1', 'Zinc'], ['l2', null], ['l3', 'Amber'])
						}
					],
					unanswered: []
				});
				expect(yield* bodyOf(gil, 'harbour sale')).toBe(NOTHING);
				expect(yield* bodyOf(gil, 'zinc')).toBe(NOTHING);
			})
		));
});

test('a resource that is too slow or fails is named, holds none of the others, and is asked alone', () =>
	run(
		Effect.gen(function* () {
			const { ada, pia, finding } = yield* openFair();
			yield* settled(ada, [
				yield* ada.CreateMaker(maker('m1', 'Lime')),
				yield* ada.CreateVault({ id: 'v1', name: 'Lime' }),
				yield* ada.CreateDrawer({ id: 'w1', name: 'Lime' })
			]);
			let isBroken = true;
			finding.current = (name, find) => {
				if (!isBroken) return find;
				if (name === 'Vaults') return Effect.never;
				return name === 'Drawers' ? Effect.die('The table is gone') : find;
			};
			const found = { resource: 'Makers', count: 1, hits: hits(['m1', 'Lime']) };
			const started = performance.now();
			expect(yield* ask(ada, 'lime')).toEqual({
				groups: [found],
				unanswered: ['Vaults', 'Drawers']
			});
			expect(performance.now() - started).toBeLessThan(2500);
			expect(yield* ask(pia, 'lime')).toEqual({ groups: [found], unanswered: [] });
			expect(yield* ask(pia, 'lime', 'Drawers')).toEqual({ groups: [], unanswered: [] });
			expect(yield* ask(ada, 'lime', 'Drawers')).toEqual({ groups: [], unanswered: ['Drawers'] });
			isBroken = false;
			expect((yield* ask(ada, 'lime', 'Drawers')).groups).toMatchObject([
				{ resource: 'Drawers', count: 1 }
			]);
		})
	));

test('one slow resource takes no other out of the answers of twenty people, nor out of a second try', () =>
	run(
		Effect.gen(function* () {
			const { ada, finding } = yield* openFair();
			yield* settled(ada, [yield* ada.CreateMaker(maker('m1', 'Lime'))]);
			finding.current = (name, find) => (name === 'Vaults' ? Effect.never : find);
			const twenty = <A, E>(search: Effect.Effect<A, E>) =>
				Effect.all(
					Array.from({ length: 20 }, () => search),
					{ concurrency: 'unbounded' }
				);
			const found = [{ resource: 'Makers', count: 1, hits: hits(['m1', 'Lime']) }];
			expect(yield* twenty(ask(ada, 'lime'))).toEqual(
				Array.from({ length: 20 }, () => ({ groups: found, unanswered: ['Vaults'] }))
			);
			const crowd = yield* Effect.forkChild(twenty(ask(ada, 'lime', 'Vaults')));
			yield* Effect.sleep('50 millis');
			const started = performance.now();
			expect((yield* ask(ada, 'lime', 'Makers')).groups).toEqual(found);
			expect(performance.now() - started).toBeLessThan(1000);
			yield* Fiber.interrupt(crowd);
		})
	));

test('a term of one letter asks no table', () =>
	run(
		Effect.gen(function* () {
			const { ada, finding } = yield* openFair();
			const asked: string[] = [];
			finding.current = (name, find) => {
				asked.push(name);
				return find;
			};
			expect(yield* bodyOf(ada, ' o ')).toBe(NOTHING);
			expect(asked).toEqual([]);
			yield* ask(ada, 'oa');
			expect(asked.length).toBeGreaterThan(0);
		})
	));

test('all searches of a server together read at most five tables at a time, and two more for one asked alone', () =>
	run(
		Effect.gen(function* () {
			const { ada, gil, finding } = yield* openFair();
			let [reading, most] = [0, 0];
			finding.current = (_, find) =>
				Effect.acquireUseRelease(
					Effect.sync(() => {
						reading += 1;
						most = Math.max(most, reading);
					}),
					() => Effect.andThen(Effect.sleep('20 millis'), find),
					() => Effect.sync(() => (reading -= 1))
				);
			const many = <A, E>(search: Effect.Effect<A, E>) =>
				Effect.all(
					Array.from({ length: 6 }, () => search),
					{ concurrency: 'unbounded' }
				);
			yield* Effect.all([many(ask(ada, 'oak')), many(ask(gil, 'oak'))], {
				concurrency: 'unbounded'
			});
			expect(most).toBe(5);
			yield* Effect.all(
				[many(ask(ada, 'oak')), many(ask(ada, 'oak', 'Makers')), many(ask(ada, 'oak', 'Deals'))],
				{ concurrency: 'unbounded' }
			);
			expect(most).toBe(7);
		})
	));

test('a search that nobody waits for any more reads no further', () =>
	run(
		Effect.gen(function* () {
			const { ada, finding } = yield* openFair();
			const [begun, stopped] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()];
			finding.current = () =>
				Effect.andThen(Deferred.succeed(begun, undefined), Effect.never).pipe(
					Effect.onInterrupt(() => Deferred.succeed(stopped, undefined))
				);
			const asking = yield* Effect.forkChild(ask(ada, 'oak'));
			yield* Deferred.await(begun);
			yield* Fiber.interrupt(asking);
			yield* Effect.timeout(Deferred.await(stopped), '500 millis');
		})
	));

test('a person without a session gets no answer', () =>
	run(
		Effect.gen(function* () {
			const { as } = yield* openMarket();
			const refused = yield* Effect.flip(
				(yield* as('zoe')).PilasterSearch({ term: 'lamp', only: null })
			);
			expect(refused).toMatchObject({ _tag: 'NotAllowed' });
		})
	));
