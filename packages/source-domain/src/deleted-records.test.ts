import * as Effect from 'effect/Effect';
import type * as Scope from 'effect/Scope';
import { expect, test } from 'vitest';
import { eventually, isFinished, lateLines, LISTING } from './testing/erasing.ts';
import { openShop, SECRET, type OpenShop } from './testing/shop.ts';

const run = <A, E>(scenario: (shop: OpenShop) => Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(Effect.flatMap(openShop(), scenario)));
const tagOf = <A, E extends { readonly _tag: string }>(ask: Effect.Effect<A, E>) =>
	Effect.map(Effect.flip(ask), ({ _tag }) => _tag);

const customer = (id: string, hidden = false) => ({
	id,
	name: `${SECRET} ${id}`,
	note: '',
	hidden
});
const order = {
	id: 'first',
	title: 'First',
	customerId: 'mug',
	tagIds: ['red', 'old'],
	lines: [{ id: 'one', text: 'One', customerId: 'mug' }]
};
const openOrder = Effect.fn(function* ({ ada }: OpenShop) {
	yield* ada.CreateCustomer(customer('mug'));
	yield* ada.CreateTag({ id: 'red', name: 'Red' });
	yield* ada.CreateTag({ id: 'old', name: 'Old' });
	yield* ada.CreateOrder(order);
});

test('a person deletes only what is archived, and only with the right to delete', () =>
	run(({ ada, as }) =>
		Effect.gen(function* () {
			yield* ada.CreateCustomer(customer('mug'));
			expect(yield* tagOf(ada.DeleteCustomer({ id: 'mug' }))).toBe('RecordNotArchived');
			expect(yield* tagOf(ada.DeleteCustomer({ id: 'cup' }))).toBe('RecordMissing');
			const bo = yield* as('bo');
			const { commits: atLeast } = yield* bo.ArchiveCustomer({ id: 'mug' });
			expect(yield* tagOf(bo.DeleteCustomer({ id: 'mug' }))).toBe('NotAllowed');
			const found = yield* ada.CustomerDetails({ id: 'mug' }, { atLeast });
			expect(found?.record).toMatchObject({ name: `${SECRET} mug`, archived: true });
		})
	));

test('who opens a deleted record reads what their rights and the rule of the records allow', () =>
	run((shop) =>
		Effect.gen(function* () {
			const { ada, as } = shop;
			yield* openOrder(shop);
			const kim = yield* as('kim');
			yield* kim.ArchiveCustomer({ id: 'mug' });
			const { commits: atLeast } = yield* kim.DeleteCustomer({ id: 'mug' });
			const opened = Effect.fn(function* (id: Parameters<typeof as>[0]) {
				const client = yield* as(id);
				const found = yield* client.CustomerDetails({ id: 'mug' }, { atLeast });
				const named = yield* client.OrderDetails({ id: 'first' }, { atLeast });
				return { found, named };
			});
			const seen = {
				record: { id: 'mug' },
				removed: true,
				history: [{ title: 'Deleted', person: 'Kim', at: expect.any(Number) }]
			};
			const deleted = { customerId: 'Deleted' };

			const toAda = yield* opened('ada');
			expect(toAda.found).toMatchObject({ ...seen, deletion: { at: expect.any(Number) } });
			expect(toAda.named).toMatchObject({
				labels: deleted,
				deleted: { customerId: ['mug'], 'lines.customerId': ['mug'] }
			});
			const toKim = yield* opened('kim');
			expect(toKim.found).toMatchObject({ ...seen, deletion: { at: expect.any(Number) } });
			expect(toKim.named).toMatchObject({
				labels: deleted,
				deleted: { customerId: ['mug'], 'lines.customerId': ['mug'] }
			});
			const toBo = yield* opened('bo');
			expect(toBo.found).toMatchObject(seen);
			expect(toBo.found).not.toHaveProperty('deletion');
			expect(toBo.named).toMatchObject({
				labels: deleted,
				deleted: { customerId: ['mug'], 'lines.customerId': ['mug'] }
			});
			const toMax = yield* opened('max');
			expect(toMax.found).toBeNull();
			expect(toMax.named?.labels).not.toHaveProperty('customerId');
			expect(toMax.named).not.toHaveProperty('deleted');
			const gil = yield* as('gil');
			expect(yield* tagOf(gil.CustomerDetails({ id: 'mug' }))).toBe('NotAllowed');
			const max = yield* as('max');
			expect(yield* tagOf(max.DeleteCustomer({ id: 'mug' }))).toBe('RecordMissing');
			yield* isFinished(ada, 'mug');
		})
	));

test('a person with the right to delete reads that a deletion runs, and then when it ended', () =>
	run(({ ada }) =>
		Effect.gen(function* () {
			yield* ada.CreateCustomer(customer('mug'));
			yield* ada.ArchiveCustomer({ id: 'mug' });
			const { commits } = yield* ada.DeleteCustomer({ id: 'mug' });
			const early = yield* ada.CustomerDetails({ id: 'mug' }, { atLeast: commits });
			const late = yield* eventually(
				ada.CustomerDetails({ id: 'mug' }),
				(found) => found?.deletion?.state === 'finished'
			);
			const begun = early?.history[0]?.at ?? 0;
			expect(early?.deletion?.at).toBeGreaterThanOrEqual(begun);
			expect(late?.deletion?.at).toBeGreaterThanOrEqual(begun);
			expect(late?.history).toEqual(early?.history);
			expect(late).toMatchObject({ record: { id: 'mug' }, labels: {} });
		})
	));

test('the ID of a deleted record stays taken, and nobody changes or restores the record', () =>
	run(({ ada }) =>
		Effect.gen(function* () {
			yield* ada.CreateCustomer(customer('mug'));
			yield* ada.ArchiveCustomer({ id: 'mug' });
			yield* ada.DeleteCustomer({ id: 'mug' });
			const refused = Effect.gen(function* () {
				expect(yield* Effect.flip(ada.CreateCustomer(customer('mug')))).toMatchObject({
					_tag: 'RecordIdRefused',
					reason: 'it belonged to a customer that was deleted for good'
				});
				const changes = { name: 'Back' };
				const update = ada.UpdateCustomer({ id: 'mug', revision: 2, changes });
				expect(yield* tagOf(update)).toBe('RecordMissing');
				expect(yield* tagOf(ada.RestoreCustomer({ id: 'mug' }))).toBe('RecordMissing');
				expect(yield* tagOf(ada.ArchiveCustomer({ id: 'mug' }))).toBe('RecordMissing');
			});
			yield* refused;
			yield* isFinished(ada, 'mug');
			yield* refused;
			const again = yield* ada.DeleteCustomer({ id: 'mug' });
			expect((yield* ada.DeleteCustomer({ id: 'mug' })).commits).toEqual(again.commits);
		})
	));

test('an order that names deleted records comes back, and one with an archived customer does not', () =>
	run((shop) =>
		Effect.gen(function* () {
			const { ada } = shop;
			yield* openOrder(shop);
			yield* ada.ArchiveOrder({ id: 'first' });
			yield* ada.ArchiveCustomer({ id: 'mug' });
			expect(yield* tagOf(ada.RestoreOrder({ id: 'first' }))).toBe('ReferenceRefused');
			yield* ada.ArchiveTag({ id: 'red' });
			yield* ada.DeleteTag({ id: 'red' });
			const { commits: gone } = yield* ada.DeleteCustomer({ id: 'mug' });
			yield* ada.CustomerDetails({ id: 'mug' }, { atLeast: gone });
			const { commits: atLeast } = yield* ada.RestoreOrder({ id: 'first' });
			const found = yield* ada.OrderDetails({ id: 'first' }, { atLeast });
			expect(found?.record).toMatchObject({
				archived: false,
				customerId: 'mug',
				tagIds: ['red', 'old'],
				lines: [{ customerId: 'mug' }]
			});
			expect(found?.labels.customerId).toBe('Deleted');
			expect(JSON.parse(found?.labels.tagIds ?? '')).toEqual({ red: 'Deleted', old: 'Old' });
			expect(JSON.stringify(found?.labels.lines)).toContain('Deleted');
			expect(found?.deleted).toEqual({
				customerId: ['mug'],
				tagIds: ['red'],
				'lines.customerId': ['mug']
			});
			const { entries } = yield* ada.OrderPage(LISTING, { atLeast });
			expect(entries).toMatchObject([{ labels: { customerId: 'Deleted' } }]);
		})
	));

test('a full list lets go of deleted tags when a person adds another one', () =>
	run((shop) =>
		Effect.gen(function* () {
			const { ada } = shop;
			yield* openOrder(shop);
			yield* ada.CreateTag({ id: 'new', name: 'New' });
			const added = (revision: number) =>
				ada.UpdateOrder({
					id: 'first',
					revision,
					changes: { tagIds: { added: ['new'], removed: [] } }
				});
			expect(yield* tagOf(added(1))).toBe('RecordUnfit');
			for (const id of ['red', 'old']) {
				yield* ada.ArchiveTag({ id });
				yield* ada.DeleteTag({ id });
			}
			const { commits: atLeast } = yield* added(1);
			const found = yield* ada.OrderDetails({ id: 'first' }, { atLeast });
			expect(found?.record).toMatchObject({ tagIds: ['new'] });
		})
	));

test('lines that somebody writes after a deletion lose what they hold of the record', () =>
	run((shop) =>
		Effect.gen(function* () {
			const { ada } = shop;
			yield* ada.CreateCustomer(customer('mug'));
			yield* ada.ArchiveCustomer({ id: 'mug' });
			yield* ada.DeleteCustomer({ id: 'mug' });
			yield* isFinished(ada, 'mug');
			yield* lateLines(shop);
		})
	));
