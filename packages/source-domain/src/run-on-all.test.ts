import * as Effect from 'effect/Effect';
import * as Schedule from 'effect/Schedule';
import type * as Scope from 'effect/Scope';
import { expect, test } from 'vitest';
import { offers, openMarket, rule, serveWithoutOffers } from './testing/market.ts';

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

const everything = { search: '', filters: {} } as const;
const ofOffers = { ...everything, lens: 'Offers' } as const;
const at = (id: number) => `p${String(id).padStart(4, '0')}`;
const some = (count: number) => Array.from({ length: count }, (_, id) => ({ id: at(id + 1) }));
const chosenBy = (id: string, chosen: object) => ({
	id,
	chosen: chosen as typeof everything,
	campaign: id
});
const twiceEach = (count: number) =>
	(['north', 'south'] as const).flatMap((shop) =>
		some(count).map(({ id }) => ({ id: `${shop} ${id}`, productId: id, shop }))
	);
const eventually = (isThere: () => boolean) =>
	Effect.sync(isThere).pipe(
		Effect.repeat({ until: (there) => there, schedule: Schedule.spaced('10 millis') }),
		Effect.timeout('30 seconds')
	);
const told = <A, E>(ask: Effect.Effect<A, E>) =>
	Effect.map(Effect.flip(ask), (failure) => JSON.parse(JSON.stringify(failure)) as unknown);
const bo = (...lacks: readonly string[]) =>
	({ id: 'bo', name: 'bo', role: 'seller', lacks }) as const;
const quick = { waits: [0, 0, 0] };

test('a run on all that a search shows leaves the records out that stay as they are', () =>
	run(
		Effect.gen(function* () {
			const { ada, stock, ended } = yield* openMarket({ pace: { read: 2 } });
			yield* stock(some(7));
			const except = [at(2), at(3), at(7), 'nobody has it'];
			yield* ada.PutOnSaleOnMany(chosenBy('all', { ...everything, except }));
			expect(yield* ended('all')).toMatchObject({ done: 4, leftOut: [] });
			expect(rule.asked.toSorted()).toEqual([at(1), at(4), at(5), at(6)]);
			yield* ada.PutOnSaleOnMany(
				chosenBy('lens', { ...everything, lens: 'Unsold', except: [at(2)] })
			);
			expect(yield* ended('lens')).toMatchObject({ done: 2, leftOut: [] });
			expect(rule.asked.slice(4).toSorted()).toEqual([at(3), at(7)]);
		})
	));

test('an agent leaves out 1,000 records at most, and the refusal names the limit', () =>
	run(
		Effect.gen(function* () {
			const { tool, stock, ended } = yield* openMarket();
			yield* stock(some(1002));
			const start = (id: string, count: number) =>
				tool(
					'ada',
					'PutOnSaleOnMany',
					chosenBy(id, { ...everything, except: some(count).map(({ id }) => id) })
				);
			expect(JSON.stringify(yield* start('over', 1001))).toContain(
				'An action leaves out at most 1,000 chosen records, and these are 1,001'
			);
			yield* start('most', 1000);
			expect(yield* ended('most')).toMatchObject({ done: 2 });
			expect(rule.asked.toSorted()).toEqual([at(1001), at(1002)]);
		})
	));

test('a run on a lens with rows of its own takes each record of all its pages once', () =>
	run(
		Effect.gen(function* () {
			const { as, stock, ended } = yield* openMarket();
			yield* stock(some(130).map((product, index) => ({ ...product, secret: index === 0 })));
			offers.rows = [...twiceEach(120), { id: 'none', productId: null, shop: 'north' }];
			const cy = yield* as('cy');
			yield* cy.PutOnSaleOnMany(chosenBy('all', { ...ofOffers, except: [at(2), at(119)] }));
			expect(yield* ended('all', cy)).toMatchObject({
				done: 117,
				leftOut: [{ outcome: 'gone', count: 1, records: [] }]
			});
			const taken = some(120).flatMap(({ id }) =>
				[at(1), at(2), at(119)].includes(id) ? [] : [id]
			);
			expect(rule.asked.toSorted()).toEqual(taken);
			expect(offers.askers).toEqual(['cy', 'cy', 'cy']);
		})
	));

test('a run on a lens with rows of its own takes the search and the filters that the lens offers', () =>
	run(
		Effect.gen(function* () {
			const { ada, tool, stock, ended } = yield* openMarket();
			yield* stock(some(12));
			offers.rows = twiceEach(12).filter(({ id }) => id !== `south ${at(11)}`);
			const narrowed = { ...ofOffers, search: '001', filters: { shop: ['south'] } };
			expect(yield* tool('ada', 'PutOnSaleOnMany', chosenBy('some', narrowed))).toMatchObject({
				isFailure: false
			});
			expect(yield* ended('some')).toMatchObject({ done: 3 });
			expect(rule.asked.toSorted()).toEqual([at(1), at(10), at(12)]);
			for (const filters of [{ unlisted: ['a'] }, { shops: ['south'] }, { state: ['draft'] }])
				expect(
					JSON.stringify(
						yield* tool('ada', 'PutOnSaleOnMany', chosenBy('never', { ...ofOffers, filters }))
					)
				).toContain(Object.keys(filters)[0]);
			expect(yield* told(ada.PilasterRunAnswer({ id: 'never' }))).toEqual({
				_tag: 'PilasterRunMissing'
			});
		})
	));

test.each(['Market/MaySort', 'Market/MayCount'])(
	'a person who lacks %s starts no run on the lens, and a run at work stops when they lose it',
	(key) =>
		run(
			Effect.gen(function* () {
				const { as, people, stock, ended, rows } = yield* openMarket();
				yield* stock(some(200));
				offers.rows = twiceEach(200);
				const asBo = yield* as('bo');
				people.set('bo', bo(key));
				expect(yield* told(asBo.PutOnSaleOnMany(chosenBy('never', ofOffers)))).toEqual({
					_tag: 'LensMissing',
					lens: 'Offers'
				});
				expect(offers.askers).toEqual([]);
				people.set('bo', bo());
				yield* asBo.PutOnSaleOnMany(chosenBy('all', ofOffers));
				yield* eventually(() => rule.asked.length > 0);
				people.set('bo', bo(key));
				const answer = yield* ended('all', asBo);
				expect(answer).toMatchObject({
					stands: { how: 'stopped', reason: { _tag: 'ListGone' } },
					done: rule.asked.length,
					leftOut: [{ outcome: 'left', count: 200 - rule.asked.length }]
				});
				expect(rule.asked.length).toBeLessThan(200);
				expect((yield* rows.stands('all')).total).toBe(200);
			})
		)
);

test('a right that ends while a run reads the lens ends the run before its first record', () =>
	run(
		Effect.gen(function* () {
			const { as, people, stock, ended } = yield* openMarket();
			yield* stock(some(120));
			offers.rows = twiceEach(60);
			offers.before = (after) => (after === null ? Effect.void : Effect.never);
			const asBo = yield* as('bo');
			yield* asBo.PutOnSaleOnMany(chosenBy('all', ofOffers));
			yield* eventually(() => offers.askers.length === 2);
			people.set('bo', bo('Market/MaySort'));
			expect((yield* ended('all', asBo)).stands).toMatchObject({
				how: 'stopped',
				reason: { _tag: 'ListGone' }
			});
			expect(rule.asked).toEqual([]);
		})
	));

test('a second page that fails once is read again, and no record is missing', () =>
	run(
		Effect.gen(function* () {
			const { ada, stock, ended } = yield* openMarket({ pace: quick });
			yield* stock(some(150));
			offers.rows = twiceEach(150);
			let fails = 1;
			offers.before = (after) =>
				after === '100' && fails-- > 0 ? Effect.die('The table is away') : Effect.void;
			yield* ada.PutOnSaleOnMany(chosenBy('all', ofOffers));
			expect(yield* ended('all')).toMatchObject({ stands: { how: 'done' }, done: 150 });
			expect(rule.asked.toSorted()).toEqual(some(150).map(({ id }) => id));
		})
	));

test.each([
	['always fails', Effect.die('The table is away'), { how: 'failed', reason: { _tag: 'Died' } }, 8],
	[
		'refuses',
		Effect.fail('closed' as const),
		{ how: 'stopped', reason: { _tag: 'ListRefused' } },
		2
	]
] as const)(
	'a second page that %s ends the run with a reason and changes nothing',
	(_, page, end, asks) =>
		run(
			Effect.gen(function* () {
				const { ada, stock, ended } = yield* openMarket({ pace: quick });
				yield* stock(some(150));
				offers.rows = twiceEach(150);
				offers.before = (after) => (after === null ? Effect.void : page);
				yield* ada.PutOnSaleOnMany(chosenBy('all', ofOffers));
				expect(yield* ended('all')).toMatchObject({ stands: end, done: 0, leftOut: [] });
				expect(offers.askers).toHaveLength(asks);
				expect(rule.asked).toEqual([]);
			})
		)
);

test('a run on a lens with rows of its own that a release removed says that its list is gone', () =>
	run(
		Effect.gen(function* () {
			const { stock, ended, startedEarlier } = yield* openMarket();
			yield* stock(some(1));
			const chosen = { search: '', filters: { shop: ['north'] }, lens: 'Bids' };
			yield* startedEarlier({ id: 'old', chosen });
			expect(yield* ended('old')).toMatchObject({
				stands: { how: 'stopped', reason: { _tag: 'ListGone' } },
				done: 0
			});
		})
	));

test('a run on all that a filter by a condition shows takes its records, and ends when the person loses a field of it', () =>
	run(
		Effect.gen(function* () {
			const { as, people, stock, ended } = yield* openMarket();
			yield* stock(some(4).map((each, at) => ({ ...each, label: at < 2 ? 'sale' : 'new' })));
			const asBo = yield* as('bo');
			const tagged = { ...everything, filters: { Tag: ['sale'] } };
			yield* asBo.PutOnSaleOnMany(chosenBy('all', { ...tagged, except: [at(2)] }));
			expect(yield* ended('all', asBo)).toMatchObject({ stands: { how: 'done' }, done: 1 });
			expect(rule.asked).toEqual([at(1)]);

			yield* stock([{ id: 'slow', label: 'sale' }]);
			rule.hangs = ({ id }) => id === 'slow';
			yield* asBo.PutOnSaleOnMany(chosenBy('first', { ids: ['slow'] }));
			yield* eventually(() => rule.asked.includes('slow'));
			yield* asBo.PutOnSaleOnMany(chosenBy('waits', tagged));
			people.set('bo', bo('label'));
			yield* asBo.PilasterCancelRun({ id: 'first' });
			expect((yield* ended('waits', asBo)).stands).toMatchObject({
				how: 'refused',
				reason: { _tag: 'FieldUnseen', field: 'Tag' }
			});
			expect(rule.asked).toEqual([at(1), 'slow']);
		})
	));

test.each([
	['whose choice a release dropped', { filters: { Tag: ['sale', 'gone'] } }],
	['whose choice of a field a release dropped', { filters: { state: ['gone'] } }],
	['whose filter a release dropped', { filters: { Gone: ['sale'] } }],
	['of a lens that dropped the filter', { filters: { Tag: ['sale'] }, lens: 'Unsold' }]
])('a waiting run %s says that its list is gone', (_, asked) =>
	run(
		Effect.gen(function* () {
			const { stock, ended, startedEarlier } = yield* openMarket();
			yield* stock([{ id: at(1), label: 'sale' }]);
			yield* startedEarlier({ id: 'old', chosen: { search: '', ...asked } });
			expect(yield* ended('old')).toMatchObject({
				stands: { how: 'stopped', reason: { _tag: 'ListGone' } },
				done: 0
			});
			expect(rule.asked).toEqual([]);
		})
	)
);

test('a server whose runs cannot ask the query of a lens stops at its start and says what to do', () =>
	run(
		Effect.gen(function* () {
			const exit = yield* Effect.exit(serveWithoutOffers());
			expect(String(exit)).toContain(
				'A run on the lens Offers of Products asks OfferPage, and the layer of Records.all lacks it. Give it the layer of OfferPage with Layer.provide'
			);
		})
	));
