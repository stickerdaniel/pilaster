import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Option from 'effect/Option';
import * as Scope from 'effect/Scope';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import * as Admin from '#repo/core/internal';
import { RecordStore } from './index.ts';
import { openDepots, type Session } from './testing/depots.ts';
import { startPostgres } from './testing/postgres.ts';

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

const HOME = {
	street: 'Hafenstraße 12',
	line2: '',
	postalCode: '20457',
	city: 'Hamburg',
	country: 'DE'
};
const PRESENT = { not: null } as const;
const BLANK = { street: '', line2: '', postalCode: '', city: '', country: '' };

const pairs = (texts: Readonly<Record<string, string>>) =>
	Object.entries(texts).map(([key, value]) => ({ key, value }));

const LABELS = pairs({ colour: 'red', size: 'L' });
const north = {
	id: 'north',
	name: 'North',
	address: HOME,
	billing: null,
	labels: LABELS,
	gates: [{ id: 'a', name: 'A', address: HOME }]
};

type Changes = Parameters<Session['client']['UpdateDepot']>[0]['changes'];
const change = ({ client }: Session, revision: number, changes: Changes) =>
	client.UpdateDepot({ id: 'north', revision, changes });
const label = (session: Session, revision: number, after: Readonly<Record<string, string>>) =>
	change(session, revision, { labels: Admin.entriesChange(LABELS, pairs(after)) });

const readOf = Effect.fn(function* ({ client, depots }: Session, atLeast: unknown) {
	yield* client.DepotDetails({ id: 'north' }, { atLeast } as never);
	return Option.getOrThrow(yield* depots.get('north'));
});

const refusalOf = <A, R>(sent: Effect.Effect<A, unknown, R>) =>
	Effect.map(Effect.flip(sent), (failure) => failure as Readonly<Record<string, unknown>>);

describe.each(Object.entries(STORES))('several values in one field in %s', (_, store) => {
	test('two people change two lines and two keys at once, and every change stays', () =>
		run(
			Effect.gen(function* () {
				const { ada, bo } = yield* openDepots(yield* store);
				yield* ada.client.CreateDepot(north);
				yield* change(ada, 1, { address: { street: 'Pier 4' } });
				yield* change(bo, 1, { address: { city: 'Bremen' } });
				yield* label(ada, 1, { colour: 'blue', size: 'L', made: '2026' });
				const { commits } = yield* label(bo, 1, { colour: 'red', owner: 'Bo' });
				const { record } = yield* readOf(ada, commits);
				expect(record.address).toEqual({ ...HOME, street: 'Pier 4', city: 'Bremen' });
				expect(record.labels).toHaveLength(3);
				expect(
					Object.fromEntries((record.labels ?? []).map((each) => [each.key, each.value]))
				).toEqual({ colour: 'blue', made: '2026', owner: 'Bo' });
			})
		));

	test('a search and a filter find a line and a key, and the country stays out', () =>
		run(
			Effect.gen(function* () {
				const { ada } = yield* openDepots(yield* store);
				const south = { ...north, id: 'south', name: 'South', labels: [] };
				const saved = [
					yield* ada.client.CreateDepot(north),
					yield* ada.client.CreateDepot({
						...south,
						address: { ...HOME, street: 'Quay 1', city: 'Ulm' }
					})
				];
				const atLeast = saved.flatMap(({ commits }) => commits);
				const found = (search: string, filters = {}) =>
					Effect.map(
						ada.client.DepotPage(
							{ search, filters, sort: { by: 'id', descending: false }, take: 5, after: null },
							{ atLeast }
						),
						({ entries }) => entries.map(({ record }) => record.id)
					);
				expect(yield* found('hafenstr')).toEqual(['north']);
				expect(yield* found('colour')).toEqual(['north']);
				expect(yield* found('RED')).toEqual(['north']);
				expect(yield* found('20457')).toEqual(['north', 'south']);
				expect(yield* found('de')).toEqual([]);
				expect(yield* found('', { address: [{ contains: 'ulm' }] })).toEqual(['south']);
				expect(yield* found('', { labels: [{ contains: 'size' }] })).toEqual(['north']);
				expect(yield* found('', { labels: [null] })).toEqual(['south']);
				expect(yield* found('', { labels: [PRESENT] })).toEqual(['north']);
			})
		));

	test('a filter by several choices or by tags finds each record that has one of them, and those that have none', () =>
		run(
			Effect.gen(function* () {
				const { ada, gil } = yield* openDepots(yield* store);
				const saved = yield* Effect.forEach(
					[
						{ id: 'a', stores: ['grain', 'steel'], tags: ['new', 'Old oak'], needs: ['roof'] },
						{ id: 'b', stores: ['steel'], tags: ['old oak'], needs: [] },
						{ id: 'c', stores: ['wood'], tags: ['a "b" \\c'] },
						{ id: 'd' }
					] as const,
					(depot) => ada.client.CreateDepot({ ...north, ...depot })
				);
				const atLeast = saved.flatMap(({ commits }) => commits);
				const found = (filters: object) =>
					Effect.gen(function* () {
						const filtered = { search: '', filters };
						const sort = { by: 'id', descending: false } as const;
						const { entries } = yield* ada.client.DepotPage(
							{ ...filtered, sort, take: 5, after: null },
							{ atLeast }
						);
						const ids = entries.map(({ record }) => record.id).join('');
						expect(yield* ada.client.DepotCount(filtered)).toBe(ids.length);
						return ids;
					});
				expect(yield* found({ stores: ['steel'] })).toBe('ab');
				expect(yield* found({ stores: ['grain', 'wood'] })).toBe('ac');
				expect(yield* found({ stores: [null] })).toBe('d');
				expect(yield* found({ stores: ['wood', null] })).toBe('cd');
				expect(yield* found({ stores: [PRESENT] })).toBe('abc');
				expect(yield* found({ stores: ['steel'], tags: ['new'] })).toBe('a');
				expect(yield* found({ stores: [] })).toBe('');
				expect(yield* found({ tags: ['old oak'] })).toBe('b');
				expect(yield* found({ tags: ['old'] })).toBe('');
				expect(yield* found({ tags: ['a "b" \\c', 'new'] })).toBe('ac');
				expect(yield* found({ tags: [null] })).toBe('d');
				expect(yield* found({ tags: [PRESENT] })).toBe('abc');
				expect(yield* found({ tags: [PRESENT, null] })).toBe('abcd');
				expect(yield* found({ tags: [PRESENT, 'new'] })).toBe('abc');
				expect(yield* found({ needs: [null] })).toBe('bcd');
				expect(yield* found({ needs: [PRESENT] })).toBe('a');
				expect(
					yield* refusalOf(gil.client.DepotCount({ search: '', filters: { labels: [PRESENT] } }))
				).toMatchObject({ _tag: 'FieldUnseen', field: 'labels' });
			})
		));
});

test('two people who change one line or one key hear about this line and this key', () =>
	run(
		Effect.gen(function* () {
			const { ada, bo } = yield* openDepots();
			yield* ada.client.CreateDepot(north);
			yield* change(ada, 1, { address: { city: 'Bremen' } });
			yield* label(ada, 2, { colour: 'blue' });
			expect(yield* refusalOf(change(bo, 1, { address: { city: 'Kiel' } }))).toMatchObject({
				_tag: 'ChangedMeanwhile',
				changes: [{ field: 'address.city', by: 'Ada', revision: 2 }]
			});
			const refused = yield* refusalOf(label(bo, 1, { colour: 'green', size: 'XL' }));
			expect(refused).toMatchObject({
				_tag: 'ChangedMeanwhile',
				record: { labels: pairs({ colour: 'blue' }) },
				changes: [
					{ field: 'labels.colour', by: 'Ada' },
					{ field: 'labels.size', by: 'Ada' }
				]
			});
			const { commits } = yield* label(bo, 1, { colour: 'blue', size: 'L' });
			expect((yield* readOf(bo, commits)).record.labels).toEqual(pairs({ colour: 'blue' }));
		})
	));

test('a needed line that goes missing is refused at its place, in a part too', () =>
	run(
		Effect.gen(function* () {
			const { ada } = yield* openDepots();
			const holey = { ...HOME, city: ' ' };
			const at = (field: string) => ({
				_tag: 'RecordUnfit',
				problems: [{ fields: [field], text: 'Enter a city.' }]
			});
			expect(yield* refusalOf(ada.client.CreateDepot({ ...north, address: holey }))).toMatchObject(
				at('address.city')
			);
			const gates = [{ id: 'a', name: 'A', address: holey }];
			expect(yield* refusalOf(ada.client.CreateDepot({ ...north, gates }))).toMatchObject(
				at('gates.a.address.city')
			);
			yield* ada.client.CreateDepot(north);
			expect(yield* refusalOf(change(ada, 1, { address: { city: '' } }))).toMatchObject(
				at('address.city')
			);
			expect(yield* refusalOf(change(ada, 1, { billing: { street: 'Pier 4' } }))).toMatchObject({
				problems: [{ fields: ['billing.city'] }, { fields: ['billing.country'] }]
			});
		})
	));

test('an address without a line is no address, for a new record and after a change', () =>
	run(
		Effect.gen(function* () {
			const { ada } = yield* openDepots();
			const { commits: made } = yield* ada.client.CreateDepot({ ...north, billing: BLANK });
			expect((yield* readOf(ada, made)).record.billing).toBeNull();
			const { commits: filled } = yield* change(ada, 1, { billing: HOME });
			expect((yield* readOf(ada, filled)).record.billing).toEqual(HOME);
			const { commits: emptied } = yield* change(ada, 2, { billing: BLANK });
			expect((yield* readOf(ada, emptied)).record.billing).toBeNull();
		})
	));

test('a list takes no more than it says, also when two people fill it at once', () =>
	run(
		Effect.gen(function* () {
			const { ada, bo } = yield* openDepots();
			yield* ada.client.CreateDepot(north);
			yield* label(ada, 1, { colour: 'red', size: 'L', made: '2026' });
			const both = { colour: 'red', size: 'L', owner: 'Bo', team: 'Blue' };
			expect(yield* refusalOf(label(bo, 1, both))).toMatchObject({
				_tag: 'RecordUnfit',
				problems: [{ fields: ['labels'], text: 'This list holds at most 4 entries.' }]
			});
			expect(yield* refusalOf(label(bo, 1, { colour: 'secret', size: 'L' }))).toMatchObject({
				_tag: 'RecordUnfit',
				problems: [{ fields: ['labels.colour'], text: 'Keep secrets elsewhere.' }]
			});
		})
	));

test('the history names each line and each key, and a person without the right reads none', () =>
	run(
		Effect.gen(function* () {
			const { ada, gil } = yield* openDepots();
			yield* ada.client.CreateDepot(north);
			yield* change(ada, 1, { address: { city: 'Bremen', line2: 'Gate B' } });
			const { commits } = yield* label(ada, 2, { colour: 'blue', 'v1.2': 'yes' });
			const { history } = yield* readOf(ada, commits);
			expect(history.slice(0, 2).map(({ changes }) => changes)).toEqual([
				[
					{ field: 'labels.colour', before: 'red', after: 'blue' },
					{ field: 'labels.v1%2E2', before: null, after: 'yes' },
					{ field: 'labels.size', before: 'L', after: null }
				],
				[
					{ field: 'address.line2', before: '', after: 'Gate B' },
					{ field: 'address.city', before: 'Hamburg', after: 'Bremen' }
				]
			]);
			const seen = yield* readOf(gil, commits);
			expect(seen.withheld).toEqual(['address', 'labels']);
			expect(JSON.stringify({ ...seen, record: { ...seen.record, gates: [] } })).not.toMatch(
				/Bremen|Hamburg|blue|colour|labels\.|address\./
			);
			for (const changes of [
				{ address: { city: 'Kiel' } },
				{ labels: Admin.entriesChange([], pairs({ colour: 'green' })) }
			])
				expect(yield* refusalOf(change(gil, 3, changes))).toMatchObject({ _tag: 'FieldClosed' });
			const page = yield* gil.client.DepotPage(
				{
					search: 'bremen',
					filters: {},
					sort: { by: 'id', descending: false },
					take: 5,
					after: null
				},
				{ atLeast: commits }
			);
			expect(page.entries).toEqual([]);
		})
	));

test('an archived record comes back with its address and its keys', () =>
	run(
		Effect.gen(function* () {
			const { ada } = yield* openDepots();
			yield* ada.client.CreateDepot(north);
			yield* ada.client.ArchiveDepot({ id: 'north' });
			const { commits } = yield* ada.client.RestoreDepot({ id: 'north' });
			const { record } = yield* readOf(ada, commits);
			expect([record.address, record.labels]).toEqual([HOME, LABELS]);
		})
	));
