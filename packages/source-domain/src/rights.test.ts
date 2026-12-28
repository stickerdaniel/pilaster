import * as Effect from 'effect/Effect';
import type * as Scope from 'effect/Scope';
import { expect, test } from 'vitest';
import { openSales } from './testing/sales.ts';

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

const START = Date.UTC(2100, 4, 17, 9, 30);
const all = { search: '', filters: {} };
const listing = { ...all, sort: { by: 'id', descending: false }, take: 25, after: null } as const;

const stocked = Effect.gen(function* () {
	const as = yield* openSales;
	const office = yield* as('office');
	const shop = yield* office.CreateShop({ id: 'lisbon', name: 'Lisbon' });
	const sale = yield* office.CreateSale({
		id: 'lamps',
		name: 'Lamps',
		shopId: 'lisbon',
		depotId: 'lisbon',
		pieces: 0,
		start: START,
		stage: 'police',
		announced: false
	});
	const atLeast = [...shop.commits, ...sale.commits];
	yield* office.SaleCount(all, { atLeast });
	yield* office.SaleDetails({ id: 'lamps' }, { atLeast });
	return { as, office };
});

test('an action whose rule reads a hidden field is not offered, and one beside it is', () =>
	run(
		Effect.gen(function* () {
			const { as, office } = yield* stocked;
			const Open = { _tag: 'Open' };
			const Absent = { _tag: 'Absent' };
			const [whole] = (yield* office.SalePage(listing)).entries;
			expect(whole?.available).toMatchObject({
				Announce: Open,
				AnnounceInTime: { ...Open, changesAt: START },
				AnnounceGoods: { _tag: 'Blocked', reason: { _tag: 'NothingToSell' } },
				AnnounceWithPolice: Open
			});
			const clerk = yield* as('clerk');
			const [row] = (yield* clerk.SalePage(listing)).entries;
			const page = yield* clerk.SaleDetails({ id: 'lamps' });
			for (const seen of [row, page]) {
				expect(seen?.withheld).toEqual(['pieces', 'start', 'stage']);
				expect(seen?.available).toMatchObject({
					Announce: Open,
					AnnounceInTime: Absent,
					AnnounceGoods: Absent,
					AnnounceWithPolice: Absent
				});
				expect(JSON.stringify(seen)).not.toMatch(new RegExp(`${START}|NothingToSell`));
			}
		})
	));

test('a person with the right to the list alone counts all records and none by a value', () =>
	run(
		Effect.gen(function* () {
			const { as } = yield* stocked;
			const counter = yield* as('counter');
			expect(yield* counter.SaleCount(all)).toBe(1);
			const answers = yield* Effect.forEach(
				[
					{ ...all, search: 'l' },
					{ ...all, search: 'x' },
					{ ...all, filters: { name: [{ contains: 'l' }] } },
					{ ...all, filters: { announced: [false] } }
				],
				(asked) => Effect.flip(counter.SaleCount(asked))
			);
			expect(answers).toMatchObject([
				{ _tag: 'FieldUnseen', field: 'name' },
				{ _tag: 'FieldUnseen', field: 'name' },
				{ _tag: 'FieldUnseen', field: 'name' },
				{ _tag: 'FieldUnseen', field: 'announced' }
			]);
			const lens = 'Lamps';
			expect(yield* Effect.flip(counter.SaleCount({ ...all, lens }))).toMatchObject({
				_tag: 'LensMissing',
				lens
			});
			expect(yield* (yield* as('reader')).SaleCount({ ...all, lens })).toBe(1);
		})
	));

test('a relation offers its records to a person who may list them, filter by them or fill in its form', () =>
	run(
		Effect.gen(function* () {
			const { as } = yield* stocked;
			const offered = Effect.fn(function* (
				role: Parameters<typeof as>[0],
				field: 'shopId' | 'depotId' = 'shopId'
			) {
				const { entries } = yield* (yield* as(role)).SaleChoices({ field, search: '' });
				return entries.map(({ label }) => label);
			});
			expect(yield* offered('reader')).toEqual(['Lisbon']);
			expect(yield* offered('editor')).toEqual(['Lisbon']);
			expect(yield* offered('driver')).toEqual(['Lisbon']);
			expect(yield* offered('guide')).toEqual([]);
			expect(yield* offered('planner', 'depotId')).toEqual(['Lisbon']);
			expect(yield* offered('driver', 'depotId')).toEqual([]);
		})
	));
