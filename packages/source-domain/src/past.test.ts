import * as Effect from 'effect/Effect';
import * as Equal from 'effect/Equal';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import type * as Scope from 'effect/Scope';
import { describe, expect, test } from 'vitest';
import * as Admin from '#repo/core/internal';
import { layerBase, openBakery, type Client } from './testing/bakery.ts';
import { receiptsOf } from './testing/receipts.ts';

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

interface Cake {
	readonly name: string;
	readonly price: number;
	readonly cost: number;
	readonly secret: boolean;
	readonly sealed: boolean;
	readonly millId: string | null;
	readonly millIds: readonly string[];
	readonly layers: ReadonlyArray<{
		readonly id: string;
		readonly name: string;
		readonly millId: string;
		readonly spareId: string | null;
	}>;
	readonly state: 'draft' | 'onSale';
	readonly weight?: number;
}
const cake: Cake & { readonly id: string } = {
	id: 'cake',
	name: 'Nut cake',
	price: 14,
	cost: 6,
	secret: false,
	sealed: false,
	millId: null,
	millIds: [],
	layers: [],
	state: 'draft'
};
type Commits = Effect.Success<ReturnType<Client['ArchiveCake']>>['commits'];

const read = (client: Client, past?: number, atLeast: Commits = []) =>
	client.CakeDetails({ id: 'cake', ...(past !== undefined && { past }) }, { atLeast });
const pastOf = (client: Client, past: number, atLeast?: Commits) =>
	Effect.map(read(client, past, atLeast), (found) => found?.past);

const changesTo = (now: object, then: object) =>
	Object.fromEntries(
		Object.entries(then).flatMap(([field, value]) => {
			const current = Reflect.get(now, field) as unknown;
			if (Equal.equals(current, value)) return [];
			if (field === 'millIds') return [[field, Admin.changeBetween(current, value)]];
			if (field === 'layers')
				return [[field, Admin.partsChange(current as Cake['layers'], value as Cake['layers'])]];
			return [[field, value]];
		})
	);

const change = Effect.fn(function* (client: Client, changes: Partial<Cake>) {
	const found = yield* read(client);
	const { commits } = yield* client.UpdateCake({
		id: 'cake',
		revision: Number(found?.record.revision),
		changes: changesTo(found?.record ?? {}, changes)
	});
	yield* read(client, undefined, commits);
	return commits;
});

const goBack = Effect.fn(function* (client: Client, past: number, without: readonly string[] = []) {
	const found = yield* read(client, past);
	const wanted = Object.entries(found?.past?.values ?? {}).filter(
		([field]) => !without.includes(field)
	);
	const changes = changesTo(found?.record ?? {}, Object.fromEntries(wanted));
	const { commits } = yield* client.UpdateCake({
		id: 'cake',
		revision: Number(found?.record.revision),
		changes
	});
	return { changes, after: yield* read(client, undefined, commits) };
});

const baked = Effect.fn(function* (given: Partial<Cake> = {}) {
	const bakery = yield* openBakery();
	for (const [id, name] of [
		['acme', 'Acme'],
		['brio', 'Brio'],
		['corn', 'Corn']
	] as const)
		yield* bakery.ada.CreateMill({ id, name, secret: false });
	const { commits } = yield* bakery.ada.CreateCake({ ...cake, ...given });
	yield* read(bakery.ada, undefined, commits);
	return bakery;
});

const opening = (found: Effect.Success<ReturnType<typeof read>>) =>
	found?.history.map(({ revision, opens }) => [revision, opens]);

test('a person goes back over the changes of several people with one change', () =>
	run(
		Effect.gen(function* () {
			const { ada, bo } = yield* baked();
			yield* change(ada, { price: 12 });
			yield* change(bo, { name: 'Cup cake' });
			yield* change(ada, { cost: 9 });
			expect(opening(yield* read(ada))).toEqual([
				[4, false],
				[3, true],
				[2, true],
				[1, true]
			]);
			const { changes, after } = yield* goBack(ada, 1);
			expect(changes).toEqual({ price: 14, name: 'Nut cake', cost: 6 });
			expect(after?.record).toMatchObject({ price: 14, name: 'Nut cake', cost: 6, revision: 5 });
			expect(after?.history).toHaveLength(5);
		})
	));

test('a value that a person leaves out stays', () =>
	run(
		Effect.gen(function* () {
			const { ada } = yield* baked();
			yield* change(ada, { price: 12, name: 'Cup cake' });
			const { after } = yield* goBack(ada, 1, ['price']);
			expect(after?.record).toMatchObject({ price: 12, name: 'Nut cake' });
		})
	));

describe('a field that is hidden from the person', () => {
	test.each([
		['has changed', { cost: 9, name: 'Cup cake' }],
		['has not changed', { name: 'Cup cake' }]
	])('is named the same when it %s, and its value stays', (_, changes) =>
		run(
			Effect.gen(function* () {
				const { ada, gil } = yield* baked();
				yield* change(ada, changes);
				const found = yield* read(gil, 1);
				expect(found?.past?.values).not.toHaveProperty('cost');
				expect(found?.past?.stays).toEqual([{ field: 'cost', why: 'closed' }]);
				yield* goBack(gil, 1);
				const cost = 'cost' in changes ? changes.cost : cake.cost;
				expect((yield* read(ada))?.record).toMatchObject({ name: 'Nut cake', cost });
			})
		)
	);

	test('stays when it was hidden then, and when it is hidden now', () =>
		run(
			Effect.gen(function* () {
				const { ada } = yield* baked();
				yield* change(ada, { sealed: true });
				yield* change(ada, { sealed: false });
				yield* change(ada, { cost: 7 });
				const then = yield* pastOf(ada, 2);
				expect(then?.stays).toContainEqual({ field: 'cost', why: 'closed' });
				expect(then?.values).not.toHaveProperty('cost');
				expect((yield* pastOf(ada, 1))?.values).toMatchObject({ cost: 6 });
				yield* change(ada, { sealed: true });
				const now = yield* pastOf(ada, 1);
				expect(now?.stays).toContainEqual({ field: 'cost', why: 'closed' });
				expect(now?.values).not.toHaveProperty('cost');
			})
		));
});

test('a field that the person may no longer change stays, and is named when its value differs', () =>
	run(
		Effect.gen(function* () {
			const { ada } = yield* baked();
			yield* change(ada, { name: 'Bun' });
			expect((yield* pastOf(ada, 1))?.stays).toEqual([]);
			expect((yield* pastOf(ada, 1))?.values).not.toHaveProperty('state');
			yield* ada.PutOnSale({ id: 'cake' });
			yield* change(ada, { price: 120 });
			const past = yield* pastOf(ada, 1);
			expect(past?.stays).toEqual([
				{ field: 'price', why: 'closed' },
				{ field: 'state', why: 'closed' }
			]);
			expect(past?.values).not.toHaveProperty('state');
			yield* change(ada, { name: 'Cup cake' });
			expect((yield* goBack(ada, 1)).after?.record).toMatchObject({
				name: 'Nut cake',
				price: 120,
				state: 'onSale'
			});
		})
	));

describe('no state opens', () => {
	const answers = Effect.fn(function* (client: Client, revisions: readonly number[]) {
		return yield* Effect.forEach(revisions, (revision) => pastOf(client, revision));
	});

	test('that was out of sight, that nobody has, or that stands today', () =>
		run(
			Effect.gen(function* () {
				const { ada, gil } = yield* baked();
				yield* change(ada, { secret: true, price: 13 });
				yield* change(ada, { secret: false, price: 15 });
				yield* change(ada, { price: 16 });
				const found = yield* read(gil, 1);
				expect(opening(found)).toEqual([
					[4, false],
					[3, true],
					[2, false],
					[1, true]
				]);
				expect(found?.past?.values).toMatchObject({ price: 14 });
				expect(yield* answers(gil, [2, 4, 9, 0, -1])).toEqual([null, null, null, null, null]);
				expect((yield* pastOf(ada, 2))?.values).toMatchObject({ price: 13 });
			})
		));

	test('of a record out of sight, and the answer is the one for an id that nobody has', () =>
		run(
			Effect.gen(function* () {
				const { ada, gil } = yield* baked();
				yield* change(ada, { secret: true });
				expect(yield* read(gil, 1)).toBeNull();
				expect(yield* gil.CakeDetails({ id: 'nobody', past: 1 })).toBeNull();
			})
		));

	test('of an archived record, and a restored one opens each state in which it was active', () =>
		run(
			Effect.gen(function* () {
				const { ada } = yield* baked();
				const archived = yield* ada.ArchiveCake({ id: 'cake' });
				const found = yield* read(ada, 1, archived.commits);
				expect(found?.past).toBeNull();
				expect(opening(found)).toEqual([
					[2, false],
					[1, false]
				]);
				const { commits } = yield* ada.RestoreCake({ id: 'cake' });
				yield* read(ada, undefined, commits);
				yield* change(ada, { price: 15 });
				expect(opening(yield* read(ada))).toEqual([
					[4, false],
					[3, true],
					[2, false],
					[1, true]
				]);
				expect(yield* pastOf(ada, 2)).toBeNull();
			})
		));

	test('for a person who may read the record and not change it', () =>
		run(
			Effect.gen(function* () {
				const { ada, pia } = yield* baked();
				yield* change(ada, { price: 15 });
				const found = yield* read(pia, 1);
				expect(found?.history[0]?.changes).toMatchObject([{ before: 14, after: 15 }]);
				expect(opening(found)).toEqual([
					[2, false],
					[1, false]
				]);
				expect(found?.past).toBeNull();
			})
		));

	test('after the record was deleted for good', () =>
		run(
			Effect.gen(function* () {
				const { ada, bo } = yield* baked({ name: 'Zanzibar' });
				yield* change(ada, { name: 'Cup cake' });
				yield* ada.ArchiveCake({ id: 'cake' });
				const { commits } = yield* ada.DeleteCake({ id: 'cake' });
				const answers = [yield* read(ada, 1, commits), yield* read(bo, 1, commits)];
				expect(answers).toMatchObject([
					{ past: null, history: [{ title: 'Deleted' }] },
					{ past: null }
				]);
				expect(answers[0]?.history[0]).not.toHaveProperty('opens');
				expect(JSON.stringify(answers)).not.toContain('Zanzibar');
			})
		));
});

describe('a reference to a record that can no longer be chosen stays', () => {
	const moved = Effect.fn(function* () {
		const bakery = yield* baked({ millId: 'acme' });
		yield* change(bakery.ada, { millId: 'brio', price: 15 });
		return bakery;
	});
	const GONE = { field: 'millId', why: 'gone' } as const;

	test('because it is archived', () =>
		run(
			Effect.gen(function* () {
				const { ada } = yield* moved();
				expect((yield* pastOf(ada, 1))?.values).toMatchObject({ millId: 'acme' });
				expect((yield* pastOf(ada, 1))?.labels).toEqual({ millId: 'Acme' });
				const { commits } = yield* ada.ArchiveMill({ id: 'acme' });
				const past = yield* pastOf(ada, 1, commits);
				expect(past?.values).not.toHaveProperty('millId');
				expect(past?.labels).toEqual({});
				expect(past?.stays).toContainEqual({ ...GONE, name: 'Acme', now: 'archived' });
				const { after } = yield* goBack(ada, 1);
				expect(after?.record).toMatchObject({ millId: 'brio', price: 14 });
			})
		));

	test('because it was deleted for good', () =>
		run(
			Effect.gen(function* () {
				const { ada } = yield* moved();
				yield* ada.ArchiveMill({ id: 'acme' });
				const { commits } = yield* ada.DeleteMill({ id: 'acme' });
				const past = yield* pastOf(ada, 1, commits);
				expect(past?.stays).toContainEqual({ ...GONE, name: 'Deleted', now: 'deleted' });
				expect(JSON.stringify(past)).not.toMatch(/acme/i);
			})
		));

	test('because it is out of sight, and the answer names neither the record nor the reason', () =>
		run(
			Effect.gen(function* () {
				const { ada, gil } = yield* moved();
				const { commits } = yield* ada.UpdateMill({
					id: 'acme',
					revision: 1,
					changes: { secret: true }
				});
				const past = yield* pastOf(gil, 1, commits);
				expect(past?.stays).toContainEqual(GONE);
				expect(JSON.stringify(past)).not.toMatch(/acme/i);
				const archived = yield* ada.ArchiveMill({ id: 'acme' });
				expect(yield* pastOf(gil, 1, archived.commits)).toEqual(past);
				const deleted = yield* ada.DeleteMill({ id: 'acme' });
				expect(yield* pastOf(gil, 1, deleted.commits)).toEqual(past);
			})
		));

	test('and one that the record still has is no loss', () =>
		run(
			Effect.gen(function* () {
				const { ada } = yield* baked({ millId: 'acme' });
				yield* change(ada, { price: 15 });
				const { commits } = yield* ada.ArchiveMill({ id: 'acme' });
				const past = yield* pastOf(ada, 1, commits);
				expect(past?.values).toMatchObject({ millId: 'acme', price: 14 });
				expect(past?.stays).toEqual([]);
			})
		));
});

test('a list of references comes back without those that can no longer be chosen', () =>
	run(
		Effect.gen(function* () {
			const { ada, gil } = yield* baked({ millIds: ['acme', 'brio', 'corn'] });
			yield* change(ada, { millIds: ['corn'] });
			const atLeast = receiptsOf(
				yield* Effect.all([
					ada.UpdateMill({ id: 'acme', revision: 1, changes: { secret: true } }),
					ada.ArchiveMill({ id: 'corn' }),
					ada.ArchiveMill({ id: 'brio' })
				])
			);
			const lost = { field: 'millIds', why: 'gone', name: 'Brio', now: 'archived' };
			const all = yield* pastOf(ada, 1, atLeast);
			expect(all?.values).toMatchObject({ millIds: ['acme', 'corn'] });
			expect(all?.stays).toContainEqual(lost);
			const some = yield* pastOf(gil, 1);
			expect(some?.values).toMatchObject({ millIds: ['corn'] });
			expect(some?.stays.filter(({ field }) => field === 'millIds')).toEqual([lost]);
			expect(JSON.stringify(some)).not.toMatch(/acme/i);
			const { after } = yield* goBack(ada, 1);
			expect(after?.record.millIds?.toSorted()).toEqual(['acme', 'corn']);
		})
	));

test('a part comes back with its id, and what it refers to stays when it can no longer be chosen', () =>
	run(
		Effect.gen(function* () {
			const layer = (id: string, millId: string, spareId: string | null = null) => ({
				id,
				name: id.toUpperCase(),
				millId,
				spareId
			});
			const { ada } = yield* baked({
				layers: [
					layer('a', 'acme'),
					layer('b', 'brio'),
					layer('c', 'brio', 'acme'),
					layer('d', 'acme')
				]
			});
			yield* change(ada, { layers: [{ ...layer('a', 'corn'), name: 'Changed' }] });
			const { commits } = yield* ada.ArchiveMill({ id: 'acme' });
			const past = yield* pastOf(ada, 1, commits);
			expect(past?.values.layers).toEqual([
				layer('a', 'corn'),
				layer('b', 'brio'),
				layer('c', 'brio')
			]);
			const lost = { why: 'gone', name: 'Acme', now: 'archived' };
			expect(past?.stays).toEqual([
				{ field: 'layers.a.millId', part: 'A', ...lost },
				{ field: 'layers.c.spareId', part: 'C', ...lost },
				{ field: 'layers.d', part: 'D', ...lost }
			]);
			const { after } = yield* goBack(ada, 1);
			expect(after?.record.layers).toEqual(past?.values.layers);
		})
	));

test('a value that a check of today refuses is answered, and the save names its field', () =>
	run(
		Effect.gen(function* () {
			const base = Layer.succeedContext(yield* Layer.build(layerBase));
			yield* Effect.scoped(
				Effect.flatMap(openBakery(base, true), ({ ada }) => ada.CreateCake({ ...cake, price: 3 }))
			);
			const { ada } = yield* openBakery(base);
			yield* change(ada, { price: 20, cost: 6 });
			const past = yield* pastOf(ada, 1);
			expect(past?.values).toMatchObject({ price: 3, weight: 1 });
			expect(yield* Effect.flip(goBack(ada, 1))).toMatchObject({
				_tag: 'RecordUnfit',
				problems: [{ fields: ['price'], text: 'The price is below the cost.' }]
			});
			yield* change(ada, { weight: 5 });
			expect((yield* goBack(ada, 1, ['price'])).changes).toEqual({ weight: 1 });
		})
	));

const sign = { id: 'door', text: 'Open', state: 'new', millIds: [], spareIds: [] };

describe('a list that the update command leaves out', () => {
	const signed = Effect.fn(function* (millIds: readonly string[]) {
		const bakery = yield* baked();
		const { ada } = bakery;
		yield* ada.UpdateMill({ id: 'acme', revision: 1, changes: { secret: true } });
		const created = yield* ada.CreateSign({ ...sign, millIds });
		yield* ada.SignDetails({ id: 'door' }, { atLeast: created.commits });
		const write = Effect.fn(function* (changes: Parameters<Client['UpdateSign']>[0]['changes']) {
			const found = yield* ada.SignDetails({ id: 'door' });
			const revision = Number(found?.record.revision);
			const { commits } = yield* ada.UpdateSign({ id: 'door', revision, changes });
			yield* ada.SignDetails({ id: 'door' }, { atLeast: commits });
		});
		yield* write({ text: 'Closed' });
		return { ...bakery, write };
	});
	const signOf = (client: Client, past: number) => client.SignDetails({ id: 'door', past });
	const LEFT_OUT = { field: 'millIds', why: 'action' };

	test.each([[['corn']], [['corn', 'acme']], [['acme']], [[]]])(
		'tells nothing about a hidden record in %j',
		(millIds) =>
			run(
				Effect.gen(function* () {
					const { gil } = yield* signed(millIds);
					const found = yield* signOf(gil, 1);
					expect(found?.record.millIds).toEqual(millIds.filter((id) => id !== 'acme'));
					expect(found?.past).toEqual({ values: { text: 'Open' }, labels: {}, stays: [] });
				})
			)
	);

	test('is named to the person who sees what was added, and to nobody else', () =>
		run(
			Effect.gen(function* () {
				const { ada, gil, write } = yield* signed(['corn']);
				yield* write({ millIds: { added: ['acme'], removed: [] } });
				expect((yield* signOf(ada, 1))?.past?.stays).toEqual([LEFT_OUT]);
				expect((yield* signOf(gil, 1))?.past?.stays).toEqual([]);
				yield* write({ millIds: { added: ['brio'], removed: [] } });
				expect((yield* signOf(gil, 1))?.past?.stays).toEqual([LEFT_OUT]);
			})
		));

	test('is not named when a record was taken out and put back', () =>
		run(
			Effect.gen(function* () {
				const { ada, write } = yield* signed(['corn', 'brio']);
				yield* write({ millIds: { added: [], removed: ['corn'] } });
				expect((yield* signOf(ada, 1))?.past?.stays).toEqual([LEFT_OUT]);
				yield* write({ millIds: { added: ['corn'], removed: [] } });
				const found = yield* signOf(ada, 1);
				expect(found?.record.millIds).toEqual(['brio', 'corn']);
				expect(found?.past?.stays).toEqual([]);
			})
		));
});

test('an update command of the project brings back the fields that it takes', () =>
	run(
		Effect.gen(function* () {
			const { ada } = yield* openBakery();
			yield* ada.CreateSign(sign);
			const { commits } = yield* ada.UpdateSign({
				id: 'door',
				revision: 1,
				changes: { text: 'Closed', state: 'old' }
			});
			const found = yield* ada.SignDetails({ id: 'door', past: 1 }, { atLeast: commits });
			expect(found?.past).toEqual({
				values: { text: 'Open' },
				labels: {},
				stays: [{ field: 'state', why: 'action' }]
			});
			yield* ada.UpdateSign({ id: 'door', revision: 2, changes: { text: 'Ajar' } });
			const archived = yield* ada.ArchiveSign({ id: 'door' });
			const kept = yield* ada.SignDetails({ id: 'door', past: 2 }, { atLeast: archived.commits });
			expect(kept?.past).toBeNull();
			const restored = yield* ada.RestoreSign({ id: 'door' });
			const again = yield* ada.SignDetails({ id: 'door', past: 2 }, { atLeast: restored.commits });
			expect(again?.past).toEqual({ values: { text: 'Closed' }, labels: {}, stays: [] });
		})
	));

test('a page asks for an earlier state through the source of its resource', () =>
	run(
		Effect.gen(function* () {
			const { ada, cakesOf } = yield* baked();
			yield* change(ada, { price: 15 });
			const cakes = yield* cakesOf('ada');
			const found = Option.getOrThrow(yield* cakes.get('cake', 1));
			expect(found.past?.values).toMatchObject({ price: 14 });
			expect(Option.getOrThrow(yield* cakes.get('cake'))).not.toHaveProperty('past');
		})
	));
