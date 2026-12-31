import * as Effect from 'effect/Effect';
import * as Schedule from 'effect/Schedule';
import type * as Scope from 'effect/Scope';
import { expect, test } from 'vitest';
import { offers, openMarket, rule } from './testing/market.ts';

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

const mug = { id: 'mug', name: 'Mug' };
const bo = (...lacks: readonly string[]) =>
	({ id: 'bo', name: 'bo', role: 'seller', lacks }) as const;
const ofLens = (lens: string) => ({ search: '', filters: {}, lens });

const reason = 'It costs us 7.';
const told = {
	input: { campaign: 'half price' },
	stands: { _tag: 'Ended', how: 'done', reason: null },
	done: 0,
	leftOut: [
		{
			outcome: 'refused',
			text: reason,
			rejection: { _tag: 'PriceBelowCost', cost: 7 },
			count: 1,
			records: [{ id: 'mug', title: 'Mug' }]
		}
	],
	again: ['mug']
};
const counted = {
	...told,
	input: null,
	leftOut: [{ outcome: 'refused', text: null, rejection: null, count: 1, records: [] }],
	again: []
};

const refusedFor = (chosen: object) =>
	Effect.gen(function* () {
		const market = yield* openMarket();
		const { as, people, stock, ended, time } = market;
		yield* stock([mug]);
		offers.rows = [{ id: 'north', productId: 'mug', shop: 'north' }];
		const asBo = yield* as('bo');
		rule.takes = '200 millis';
		yield* asBo.PutOnSaleOnMany({
			id: 'sale',
			chosen: chosen as ReturnType<typeof ofLens>,
			campaign: 'half price'
		});
		yield* Effect.sync(() => rule.asked.length).pipe(
			Effect.repeat({ until: (asked) => asked > 0, schedule: Schedule.spaced('10 millis') }),
			Effect.timeout('30 seconds')
		);
		yield* time.jump('1 minute');
		yield* ended('sale', asBo);
		const answerWithout = (...rights: readonly string[]) =>
			Effect.suspend(() => {
				people.set('bo', bo(...rights));
				return asBo.PilasterRunAnswer({ id: 'sale' });
			});
		return { ...market, asBo, answerWithout };
	});

const endedEarlier = (run: object) =>
	Effect.gen(function* () {
		const market = yield* openMarket();
		const { rows, stock, startedEarlier } = market;
		yield* stock([mug]);
		const started = { resource: 'Products', action: 'PutOnSale', ...run };
		yield* rows.enter('old', { person: 'ada', ...started, chosen: null });
		const refusal = JSON.stringify({ _tag: 'PriceBelowCost', cost: 7 });
		yield* rows.plan('old', [
			{ id: 'mug', input: null, settled: { outcome: 'refused', reason: refusal } }
		]);
		yield* rows.end('old', { how: 'done', reason: null });
		yield* startedEarlier({ id: 'old', ...started, input: { campaign: 'half price' } });
		return market;
	});

test.each([
	['chosen records', { ids: ['mug'] }, ['Market/MaySell', 'Market/MayList', 'Market/MayOpen']],
	['a lens of a resource', ofLens('Unsold'), ['Market/MaySell']],
	[
		'a lens with rows of its own',
		ofLens('Offers'),
		['Market/MaySell', 'Market/MaySort', 'Market/MayCount']
	]
])('a run on %s tells its reasons only with each of its rights', (_, chosen, rights) =>
	run(
		Effect.gen(function* () {
			const { answerWithout } = yield* refusedFor(chosen);
			expect(yield* answerWithout()).toMatchObject(told);
			for (const right of rights)
				expect([right, yield* answerWithout(right)]).toMatchObject([right, counted]);
			expect(yield* answerWithout()).toMatchObject(told);
		})
	)
);

test('the page, the bell and a tool read no reason of a run without its right', () =>
	run(
		Effect.gen(function* () {
			const { asBo, answerWithout, panelOf, tool } = yield* refusedFor({
				ids: ['mug']
			});
			const { runs } = yield* panelOf('bo');
			const reads = () =>
				Effect.all([
					runs ? runs.answer('sale') : Effect.die('The Api serves runs'),
					tool('bo', 'PilasterRunAnswer', { id: 'sale' }),
					asBo.PilasterPulse({ desk: null, notices: true })
				]);
			const [page, agent] = (yield* reads()).map((each) => JSON.stringify(each));
			expect([page, agent]).toEqual([
				expect.stringContaining(reason),
				expect.stringContaining(reason)
			]);
			yield* answerWithout('Market/MaySell');
			const without = yield* reads();
			expect(JSON.stringify(without)).not.toMatch(/cost/i);
			expect(without[2]).toMatchObject({
				runs: [{ id: 'sale', count: 1, done: 0, left: 0 }],
				notices: { list: [{ text: 'Put 1 product on sale: 0 done, 1 left out.' }] }
			});
		})
	));

test.each([
	['action', { action: 'SellByWeight', chosen: { ids: ['mug'] } }],
	['resource', { resource: 'Baskets', chosen: { ids: ['mug'] } }]
])('a run whose %s the new version no longer has counts its records alone', (_, gone) =>
	run(
		Effect.gen(function* () {
			const { ada, panelOf } = yield* endedEarlier(gone);
			expect(yield* ada.PilasterRunAnswer({ id: 'old' })).toMatchObject(counted);
			const { runs } = yield* panelOf('ada');
			expect(yield* runs?.answer('old') ?? Effect.void).toMatchObject(counted);
			expect((yield* ada.PilasterPulse({ desk: null })).runs).toMatchObject([
				{ id: 'old', count: 1 }
			]);
		})
	)
);

test('a person with the rights of a run reads its reasons after its lens got another name', () =>
	run(
		Effect.gen(function* () {
			const { ada, people } = yield* endedEarlier({ chosen: ofLens('Requests') });
			expect(yield* ada.PilasterRunAnswer({ id: 'old' })).toMatchObject(told);
			people.set('ada', { ...bo('Market/MaySell'), id: 'ada' });
			expect(yield* ada.PilasterRunAnswer({ id: 'old' })).toMatchObject(counted);
		})
	));

test('a run under way tells what the person typed only with its rights', () =>
	run(
		Effect.gen(function* () {
			const { as, people, stock } = yield* openMarket();
			yield* stock([mug]);
			rule.hangs = () => true;
			const asBo = yield* as('bo');
			yield* asBo.PutOnSaleOnMany({ id: 'sale', chosen: { ids: ['mug'] }, campaign: 'spring' });
			const answer = asBo.PilasterRunAnswer({ id: 'sale' });
			expect(yield* answer).toMatchObject({ input: { campaign: 'spring' }, leftOut: [] });
			people.set('bo', bo('Market/MaySell'));
			expect(yield* answer).toMatchObject({ action: 'PutOnSale', input: null, leftOut: [] });
		})
	));
