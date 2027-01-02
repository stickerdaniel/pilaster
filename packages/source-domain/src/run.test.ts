import * as Cause from 'effect/Cause';
import * as Context from 'effect/Context';
import * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Deferred from 'effect/Deferred';
import * as Fiber from 'effect/Fiber';
import * as Layer from 'effect/Layer';
import * as Logger from 'effect/Logger';
import { writingTo } from './testing/log.ts';
import * as Schedule from 'effect/Schedule';
import * as Scope from 'effect/Scope';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { SqlClient } from 'effect/sql/SqlClient';
import { PRODUCT_NAME } from '#repo/core/internal';
import { memoryRuns, type Held } from './run-rows.ts';
import { RecordStore } from './store.ts';
import {
	connectWithout,
	openMarket,
	RIGHTS,
	rule,
	Sell,
	sendWithoutParts,
	serveWithout,
	task
} from './testing/market.ts';
import { startPostgres, tablesAlone } from './testing/postgres.ts';
import { withoutRandomUuid } from './testing/random-uuid.ts';

const scope = Scope.makeUnsafe();
let postgres: Effect.Success<typeof startPostgres>;
beforeAll(async () => {
	postgres = await Effect.runPromise(Effect.provideService(startPostgres, Scope.Scope, scope));
}, 120_000);
afterAll(() => Effect.runPromise(Scope.close(scope, Exit.void)));

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

type Market = Effect.Success<ReturnType<typeof openMarket>>;

const everything = { search: '', filters: {} } as const;
const at = (id: number) => `p${String(id).padStart(4, '0')}`;
const some = (count: number) => Array.from({ length: count }, (_, id) => ({ id: at(id + 1) }));
const chosenBy = (id: string, chosen: object = everything) => ({
	id,
	chosen: chosen as typeof everything,
	campaign: id
});
const escaped = (text: string) => text.replace(/[.[\]]/g, '\\$&');
const quick = { waits: [0, 0, 0] };
const started = { person: 'ada', resource: 'Products', action: 'PutOnSale', chosen: null };
const eventually = <A, E>(ask: Effect.Effect<A, E>, isThere: (found: A) => boolean) =>
	ask.pipe(
		Effect.repeat({ until: isThere, schedule: Schedule.spaced('10 millis') }),
		Effect.timeout('30 seconds')
	);
const told = <A, E>(ask: Effect.Effect<A, E>) =>
	Effect.map(Effect.flip(ask), (failure) => JSON.parse(JSON.stringify(failure)) as unknown);
const askedBy = Effect.fnUntraced(function* <A, E>(
	{ directory }: Pick<Market, 'directory'>,
	start: Effect.Effect<A, E>
) {
	const before = directory.asks;
	yield* start;
	yield* eventually(
		Effect.sync(() => directory.asks),
		(asks) => asks > before
	);
});
const tookOf = <A, E>(ask: Effect.Effect<A, E>) =>
	Effect.map(Effect.timed(ask), ([took]) => Duration.toMillis(took));

describe.each([
	['memory', Effect.succeed(RecordStore.layerMemory)],
	['Postgres', Effect.suspend(() => Effect.map(postgres.emptyDatabase, ({ store }) => store))]
] as const)('a run with its lines in %s', (_, database) => {
	test('46 matches end with 43 done and the names of the 3 that were left out', () =>
		run(
			Effect.gen(function* () {
				const { ada, tool, stock, ended } = yield* openMarket({ store: yield* database });
				const products = some(46);
				yield* stock(
					products.map(({ id }, index) => ({
						id,
						locked: index < 2,
						state: index === 2 ? 'soldOut' : 'draft'
					}))
				);
				yield* ada.PutOnSaleOnMany(chosenBy('spring'));
				const answer = yield* ended('spring');
				expect(answer).toMatchObject({
					resource: 'Products',
					action: 'PutOnSale',
					input: { campaign: 'spring' },
					stands: { how: 'done', reason: null },
					done: 43,
					leftOut: [
						{
							outcome: 'refused',
							text: 'It is locked.',
							rejection: { _tag: 'ProductLocked' },
							count: 2,
							records: [
								{ id: at(1), title: `Product ${at(1)}` },
								{ id: at(2), title: `Product ${at(2)}` }
							]
						},
						{
							outcome: 'notNow',
							text: 'It is sold out.',
							count: 1,
							records: [{ id: at(3), title: `Product ${at(3)}` }]
						}
					],
					again: [at(1), at(2), at(3)]
				});
				expect(yield* tool('ada', 'PilasterRunAnswer', { id: 'spring' })).toMatchObject({
					isFailure: false,
					result: JSON.parse(JSON.stringify(answer))
				});
				expect((yield* ada.PilasterPulse({ desk: null })).runs).toMatchObject([
					{ id: 'spring', count: 46, done: 43, left: 0, stands: { _tag: 'Ended' } }
				]);
				const sold = yield* ada.ProductDetails({ id: at(46) });
				expect(sold?.record).toMatchObject({ state: 'onSale', campaign: 'spring' });
				expect(sold?.history).toHaveLength(2);
			})
		));

	test('a record whose command always dies fails after 4 attempts, and all others are done', () =>
		run(
			Effect.gen(function* () {
				const { ada, stock, ended } = yield* openMarket({ store: yield* database, pace: quick });
				yield* stock(some(60));
				rule.dies = ({ id }) => id === at(1);
				yield* ada.PutOnSaleOnMany(chosenBy('spring'));
				expect(yield* ended('spring')).toMatchObject({
					stands: { how: 'done' },
					done: 59,
					leftOut: [{ outcome: 'failed', count: 1, records: [{ id: at(1) }] }]
				});
				expect(rule.asked.filter((id) => id === at(1))).toHaveLength(4);
			})
		));

	test('a record that was at work when its server died stands behind the others', () =>
		run(
			Effect.gen(function* () {
				const { rows } = yield* openMarket({ store: yield* database });
				yield* rows.enter('spring', started);
				const lines = [at(1), at(2)].map((id) => ({ id, input: '{}', settled: null }));
				yield* rows.plan('spring', lines);
				yield* rows.sending('spring', at(1), quick.waits);
				const open = yield* rows.open('spring', 1);
				expect(open).toMatchObject([{ id: at(2), tries: 0, cut: false }]);
				yield* rows.settle('spring', [{ id: at(2), mark: '', outcome: 'done', reason: null }]);
				expect(yield* rows.open('spring', 1)).toMatchObject([{ id: at(1), tries: 1, cut: true }]);
			})
		));

	test('7 days after its end a run has left its id and nothing else', () =>
		run(
			Effect.gen(function* () {
				const market = yield* openMarket({ store: yield* database });
				const { ada, stock, ended, time, rows, keptOf, heardOf } = market;
				yield* stock([{ id: at(1), locked: true }, { id: at(2) }]);
				yield* ada.PutOnSaleOnMany(chosenBy('spring', { search: 'Product', filters: {} }));
				yield* ended('spring');
				expect(yield* rows.open('spring', 9)).toEqual([]);
				expect(JSON.stringify(yield* heardOf('spring'))).toContain('Product');
				yield* ada.PilasterCancelRun({ id: 'spring' }, { commandId: 'forgotten' });
				yield* time.jump('6 days');
				yield* Effect.sleep('100 millis');
				expect((yield* ended('spring')).leftOut).toHaveLength(1);
				yield* time.jump('1 day');
				yield* eventually(
					keptOf('spring'),
					(kept) => JSON.stringify(kept) === '{"forgotten":true}'
				);
				yield* eventually(rows.leftOut('spring'), (lines) => lines.length === 0);
				expect(yield* rows.ended('spring')).toBeNull();
				expect(yield* heardOf('spring')).toEqual(['{"_tag":"PilasterRunForgotten","id":"spring"}']);
				expect(yield* told(ada.PilasterRunAnswer({ id: 'spring' }))).toMatchObject({
					_tag: 'PilasterRunMissing'
				});
				yield* time.jump('1 day');
				expect(yield* told(ada.PutOnSaleOnMany(chosenBy('spring')))).toMatchObject({
					_tag: 'PilasterRunNotYours',
					id: 'spring'
				});
			})
		));

	test('a record that is deleted for good leaves each line, and a run that reads begins again', () =>
		run(
			Effect.gen(function* () {
				const { ada, stock, ended, rows } = yield* openMarket({ store: yield* database });
				yield* stock([{ id: at(1), locked: true }, { id: at(2) }]);
				yield* ada.PutOnSaleOnMany(chosenBy('spring'));
				yield* ended('spring');
				yield* rows.erase('Products', [at(1)]);
				expect(yield* rows.leftOut('spring')).toEqual([
					{ id: null, settled: { outcome: 'refused', reason: null } }
				]);
				expect((yield* ada.PilasterRunAnswer({ id: 'spring' })).leftOut).toEqual([
					{ outcome: 'gone', text: null, rejection: null, count: 1, records: [] }
				]);

				const line = { id: at(1), input: '{}', settled: null };
				yield* rows.enter('reads', started);
				const { taken } = yield* rows.turn('reads');
				yield* rows.reads('reads', 'Products');
				yield* rows.erase('Products', [at(1)]);
				expect(yield* rows.erasing('Products')).toBe(1);
				yield* rows.erased('Products');
				expect(yield* rows.erasing('Products')).toBe(1);
				expect(yield* rows.plan('reads', [line])).toBe(false);
				yield* rows.leave('reads', taken);
				expect(yield* rows.erasing('Products')).toBe(0);
				expect(yield* rows.turn('reads')).toMatchObject({ wait: 0.25 });
				yield* rows.erased('Products');
				expect(yield* rows.turn('reads')).toMatchObject({ ahead: 0, wait: 0 });
				expect(yield* rows.plan('reads', [line])).toBe(true);
			})
		));

	test('a command that carries the id of a run and a record takes no record from the run', () =>
		run(
			Effect.gen(function* () {
				const { ada, as, people, stock, ended } = yield* openMarket({ store: yield* database });
				yield* stock(some(4).map((product, index) => ({ ...product, secret: index === 3 })));
				people.set('di', { id: 'di', name: 'di', role: 'seller', lacks: [RIGHTS[3].key] });
				const [bo, cy, di] = [yield* as('bo'), yield* as('cy'), yield* as('di')];
				const named = (id: string) => ({ commandId: `spring/${id}` });
				yield* di.UpdateProduct(
					{ id: at(1), revision: 1, changes: { name: 'By di' } },
					named(at(1))
				);
				yield* bo.PutOnSale({ id: at(2), campaign: 'Other' }, named(at(2)));
				yield* bo.UpdateProduct({ id: at(2), revision: 2, changes: { state: 'draft' } });

				yield* ada.PutOnSaleOnMany(chosenBy('spring', { ids: some(4).map(({ id }) => id) }));
				expect(yield* ended('spring')).toMatchObject({ done: 4, leftOut: [] });
				for (const { id } of some(4))
					expect((yield* ada.ProductDetails({ id }))?.record).toMatchObject({
						state: 'onSale',
						campaign: 'spring'
					});

				const again = { id: at(4), campaign: 'Other' };
				expect(yield* told(cy.PutOnSale(again, named(at(4))))).toEqual({ _tag: 'RecordMissing' });
				expect(yield* told(di.PutOnSale(again, named(at(4))))).toMatchObject({
					_tag: 'NotAllowed'
				});
			})
		));

	test('a record whose own value does not fit the command is left out alone, and the log names its field', () => {
		const said: string[] = [];
		return run(
			Effect.gen(function* () {
				const { ada, stock, ended } = yield* openMarket({ store: yield* database });
				yield* stock([{ id: 'a' }, { id: 'b', label: 'Quagga' }, { id: 'c' }]);
				yield* ada.LabelProductOnMany(chosenBy('spring', { ids: ['a', 'b', 'c'] }));
				expect(yield* ended('spring')).toMatchObject({
					stands: { how: 'done' },
					done: 2,
					leftOut: [{ outcome: 'failed', text: null, count: 1, records: [{ id: 'b' }] }]
				});
				const about = said.filter((line) => line.includes('spring/b'));
				expect(about).toEqual([expect.stringContaining('does not fit LabelProduct in text')]);
				expect(said.join('\n')).not.toContain('Quagga');
			}).pipe(Effect.provide(Logger.layer([writingTo(said)])))
		);
	});

	test('a command that needs a closed field of its record is refused by the name of the reason', () =>
		run(
			Effect.gen(function* () {
				const { as, people, stock, ended } = yield* openMarket({ store: yield* database });
				yield* stock([{ id: 'a', label: 'Quagga' }]);
				people.set('di', { id: 'di', name: 'di', role: 'seller', lacks: ['label'] });
				const di = yield* as('di');
				yield* di.LabelProductOnMany(chosenBy('spring', { ids: ['a'] }));
				const answer = yield* ended('spring', di);
				expect(answer).toMatchObject({
					done: 0,
					leftOut: [
						{
							outcome: 'refused',
							text: 'It needs a value that is closed to you.',
							rejection: { _tag: 'FieldUnseen', field: 'label' }
						}
					]
				});
				expect(JSON.stringify(answer)).not.toContain('Quagga');
			})
		));

	test('each change of a run names the command that started it', () =>
		run(
			Effect.gen(function* () {
				const { ada, stock, ended, causedBy } = yield* openMarket({ store: yield* database });
				yield* stock(some(2));
				yield* ada.PutOnSaleOnMany(chosenBy('spring'), { commandId: 'start-of-spring' });
				expect(yield* ended('spring')).toMatchObject({ done: 2 });
				const changed = yield* eventually(causedBy('start-of-spring'), ({ length }) => length > 1);
				expect(changed.toSorted()).toEqual([at(1), at(2)]);
			})
		));

	test('the rule of each turn gets the person as the directory has them now', () =>
		run(
			Effect.gen(function* () {
				const { ada, people, stock, ended } = yield* openMarket({
					store: yield* database,
					pace: { inATurn: 1 }
				});
				yield* stock(some(3));
				rule.dies = () => {
					people.set('ada', { id: 'ada', name: 'Ada Reed', role: 'seller', lacks: [] });
					return false;
				};
				yield* ada.PutOnSaleOnMany(chosenBy('spring'));
				expect(yield* ended('spring')).toMatchObject({ done: 3 });
				expect(rule.askers).toEqual(['ada', 'Ada Reed', 'Ada Reed']);
			})
		));

	test('of six runs one has its turn at a time, and each of them moves on', () =>
		run(
			Effect.gen(function* () {
				const { ada, stock, ended } = yield* openMarket({
					store: yield* database,
					pace: { inATurn: 5 }
				});
				yield* stock(some(60));
				const names = ['a', 'b', 'c', 'd', 'e', 'f'];
				yield* Effect.forEach(names, (name, index) =>
					ada.PutOnSaleOnMany(
						chosenBy(name, {
							ids: some(60)
								.slice(index * 10, index * 10 + 10)
								.map(({ id }) => id)
						})
					)
				);
				yield* Effect.forEach(names, (name) => ended(name));
				const order = rule.asked.map((id) => names[Math.floor((Number(id.slice(1)) - 1) / 10)]);
				const turns = Array.from({ length: 12 }, (_, turn) => order.slice(turn * 5, turn * 5 + 5));
				expect(turns.every((turn) => new Set(turn).size === 1)).toBe(true);
				expect(new Set(turns.slice(0, 6).map(([name]) => name)).size).toBeGreaterThan(3);
			})
		));
});

const inMemory = Effect.sync(() => {
	const held = new Map<string, Held>();
	return {
		rows: memoryRuns(held),
		kept: Effect.sync(() => JSON.stringify([...held.values()].map(({ lines }) => lines))),
		goBack: (run: string, seconds: number) =>
			Effect.sync(() => {
				const its = held.get(run);
				if (its)
					Object.assign(its, {
						asked: its.asked - seconds * 1000,
						busy: its.busy - seconds * 1000
					});
			})
	};
});
const inPostgres = Effect.gen(function* () {
	const { client } = yield* postgres.emptyDatabase;
	const sql = Context.get(yield* Layer.build(client), SqlClient);
	const store = Context.get(yield* Layer.build(tablesAlone(client)), RecordStore);
	return {
		rows: store.runs,
		kept: Effect.map(sql`SELECT * FROM ${sql(`${PRODUCT_NAME}_run_lines`)}`, (lines) =>
			JSON.stringify(lines)
		),
		goBack: (run: string, seconds: number) =>
			sql`UPDATE ${sql(`${PRODUCT_NAME}_runs`)} SET asked = asked - make_interval(secs => ${seconds}),
				busy = busy - make_interval(secs => ${seconds}) WHERE id = ${run}`
	};
});

describe.each([
	['memory', inMemory],
	['Postgres', inPostgres]
] as const)('the lines of a run in %s', (_, open) => {
	const lines = [at(1), at(2)].map((id) => ({
		id,
		input: `{"text":"${id} value"}`,
		settled: null
	}));

	test('lose the value of a record that is settled, and of each record when the run ends', () =>
		run(
			Effect.gen(function* () {
				const { rows, kept } = yield* open;
				yield* rows.enter('spring', started);
				yield* rows.plan('spring', lines);
				expect(yield* kept).toContain(`${at(1)} value`);
				yield* rows.settle('spring', [{ id: at(1), mark: '', outcome: 'done', reason: null }]);
				expect(yield* kept).not.toContain(`${at(1)} value`);
				expect(yield* kept).toContain(`${at(2)} value`);
				yield* rows.end('spring', { how: 'canceled', reason: null });
				expect(yield* kept).not.toContain('value');
			})
		));

	test('carry a mark each, which stays through an attempt and differs from run to run', () =>
		run(
			Effect.gen(function* () {
				const { rows } = yield* open;
				const marksOf = (name: string) =>
					Effect.map(rows.open(name, 9), (found) => found.map(({ mark }) => mark).sort());
				for (const name of ['spring', 'summer']) {
					yield* rows.enter(name, started);
					yield* rows.plan(name, lines);
				}
				const marks = yield* marksOf('spring');
				expect(new Set([...marks, ...(yield* marksOf('summer'))]).size).toBe(4);
				yield* rows.sending('spring', at(1), quick.waits);
				expect(yield* marksOf('spring')).toEqual(marks);
			})
		));

	test('wait for a run at work until its server was silent for 30 seconds', () =>
		run(
			Effect.gen(function* () {
				const { rows, goBack } = yield* open;
				yield* rows.enter('first', started);
				yield* rows.enter('second', started);
				expect(yield* rows.turn('first')).toMatchObject({ ahead: 0, wait: 0 });
				yield* goBack('first', 25);
				expect(yield* rows.turn('second')).toMatchObject({ ahead: 1, wait: 0 });
				yield* goBack('first', 6);
				expect(yield* rows.turn('second')).toMatchObject({ ahead: 0, wait: 0 });
			})
		));

	test('wait for an earlier run until nobody asked for it for 15 seconds', () =>
		run(
			Effect.gen(function* () {
				const { rows, goBack } = yield* open;
				yield* rows.enter('first', started);
				yield* rows.enter('second', started);
				yield* goBack('first', 10);
				expect(yield* rows.turn('second')).toMatchObject({ ahead: 1, wait: 0 });
				yield* goBack('first', 6);
				expect(yield* rows.turn('second')).toMatchObject({ ahead: 0, wait: 0 });
			})
		));

	test('take a step, a file and a result from the last server that took the turn, and from no other', () =>
		run(
			Effect.gen(function* () {
				const { rows, goBack } = yield* open;
				yield* rows.enter('report', { ...started, chosen: null, lane: 'works' });
				yield* rows.reads('report', 'Products');
				const { taken: lost } = yield* rows.turn('report');
				yield* goBack('report', 31);
				const { taken } = yield* rows.turn('report');
				const writes = (turn: number) =>
					Effect.all([
						rows.remember('report', turn, 'sum', `${turn}`),
						rows.writes('report', turn, `works/${turn}`),
						rows.finish('report', turn, { text: `${turn}` })
					]);
				expect(yield* writes(lost)).toEqual([false, false, false]);
				yield* rows.erase('Products', [at(1)]);
				expect(yield* writes(taken)).toEqual([false, false, false]);
				yield* rows.leave('report', taken);
				yield* rows.erased('Products');
				expect(yield* writes(taken)).toEqual([false, false, false]);
				expect(yield* rows.answer('report', 'sum')).toBeNull();
				const { taken: next } = yield* rows.turn('report');
				expect(yield* writes(next)).toEqual([true, true, true]);
				expect(yield* writes(next)).toEqual([false, false, false]);
				expect(yield* rows.result('report')).toEqual({
					result: { text: `${next}` },
					erased: false,
					reads: ['Products']
				});
			})
		));
});

const REFUSED = RIGHTS.map(({ key }) => [key] as const);

test.each(REFUSED)('a person who lacks %s starts no run, however the records are chosen', (key) =>
	run(
		Effect.gen(function* () {
			const { ada, as, people, stock, tool, ended } = yield* openMarket();
			yield* stock(some(2));
			people.set('bo', { id: 'bo', name: 'bo', role: 'seller', lacks: [key] });
			const bo = yield* as('bo');
			const ways = [everything, { ids: [at(1), at(2)] }, { ids: ['nobody has it'] }];
			for (const [index, chosen] of ways.entries()) {
				const start = chosenBy(`run ${index}`, chosen);
				const refusal = { _tag: 'NotAllowed', right: key };
				expect(yield* told(bo.PutOnSaleOnMany(start))).toEqual(refusal);
				expect(yield* tool('bo', 'PutOnSaleOnMany', start)).toMatchObject({
					isFailure: true,
					result: refusal
				});
				yield* ada.PutOnSaleOnMany(start);
				yield* ended(start.id);
			}
		})
	)
);

const taken: ReadonlyArray<readonly [string, string, (market: Market) => void]> = [
	...RIGHTS.map(
		({ key }) =>
			[
				`loses ${key}`,
				'RightGone',
				({ people }: Market) =>
					people.set('bo', { id: 'bo', name: 'bo', role: 'seller', lacks: [key] })
			] as const
	),
	[
		'gets the role nobody',
		'RightGone',
		({ people }) => people.set('bo', { id: 'bo', name: 'bo', role: 'nobody', lacks: [] })
	],
	['leaves the directory', 'PersonGone', ({ people }) => people.delete('bo')]
];

test.each(taken)('a run stops before its next turn when its person %s', (_, reason, take) =>
	run(
		Effect.gen(function* () {
			const market = yield* openMarket();
			const { as, people, stock, ended } = market;
			yield* stock(some(200));
			const bo = yield* as('bo');
			yield* bo.PutOnSaleOnMany(chosenBy('spring'));
			yield* eventually(
				Effect.sync(() => rule.asked.length),
				(asked) => asked > 0
			);
			const before = rule.asked.length;
			take(market);
			yield* eventually(market.rows.ended('spring'), (end) => end !== null);
			const { asked } = rule;
			expect(asked.length - before).toBeLessThanOrEqual(40);
			people.set('bo', { id: 'bo', name: 'bo', role: 'seller', lacks: [] });
			const left = 200 - asked.length;
			expect(yield* ended('spring', bo)).toMatchObject({
				stands: { how: 'stopped', reason: { _tag: reason } },
				done: asked.length,
				leftOut: [{ outcome: 'left', count: left }]
			});
		})
	)
);

test('a run asks within its turn too, so a slow command is the last one after a second', () =>
	run(
		Effect.gen(function* () {
			const market = yield* openMarket({ pace: { turn: 60_000, atOnce: 1 } });
			const { as, people, stock, ended } = market;
			yield* stock(some(40));
			rule.takes = '300 millis';
			const bo = yield* as('bo');
			yield* bo.PutOnSaleOnMany(chosenBy('spring'));
			yield* eventually(
				Effect.sync(() => rule.asked.length),
				(asked) => asked > 0
			);
			people.set('bo', { id: 'bo', name: 'bo', role: 'nobody', lacks: [] });
			yield* eventually(market.rows.ended('spring'), (end) => end !== null);
			const { asked } = rule;
			expect(asked.length).toBeLessThan(10);
			people.set('bo', { id: 'bo', name: 'bo', role: 'seller', lacks: [] });
			expect(yield* ended('spring', bo)).toMatchObject({
				stands: { how: 'stopped', reason: { _tag: 'RightGone' } },
				done: asked.length,
				leftOut: [{ outcome: 'left', count: 40 - asked.length }]
			});
		})
	));

const blocked = Effect.fn(function* ({ ada, stock, rows }: Market, count = 5) {
	yield* stock(some(count));
	rule.hangs = ({ id }) => id === at(1);
	yield* ada.PutOnSaleOnMany(chosenBy('first', { ids: [at(1)] }));
	yield* eventually(rows.stands('first'), ({ total }) => total === 1);
	yield* eventually(
		Effect.sync(() => rule.asked.length),
		(asked) => asked > 0
	);
});

test('a run whose person becomes nobody while it waits reads no row', () =>
	run(
		Effect.gen(function* () {
			const market = yield* openMarket();
			const { as, people, directory, rows, ended } = market;
			yield* blocked(market);
			const bo = yield* as('bo');
			const { answers } = directory;
			let isAsked = false;
			directory.answers = (id) => {
				isAsked ||= id === 'bo';
				return answers(id);
			};
			yield* bo.PutOnSaleOnMany(chosenBy('second', { ids: [at(2)] }));
			yield* eventually(rows.stands('second'), ({ before }) => before === 1);
			expect((yield* bo.PilasterRunAnswer({ id: 'second' })).stands).toEqual({
				_tag: 'Waiting',
				before: 1
			});
			yield* eventually(
				Effect.sync(() => isAsked),
				(asked) => asked
			);
			people.set('bo', { id: 'bo', name: 'bo', role: 'nobody', lacks: [] });
			yield* eventually(rows.ended('second'), (end) => end !== null);
			people.set('bo', { id: 'bo', name: 'bo', role: 'seller', lacks: [] });
			expect(yield* ended('second', bo)).toMatchObject({
				stands: { how: 'stopped', reason: { _tag: 'RightGone' } },
				done: 0,
				leftOut: []
			});
			expect((yield* rows.stands('second')).total).toBeNull();
			expect(rule.asked).not.toContain(at(2));
		})
	));

test('a run on everything that matches takes a filter with two values', () =>
	run(
		Effect.gen(function* () {
			const { ada, stock, ended } = yield* openMarket();
			yield* stock([
				{ id: at(1), state: 'draft' },
				{ id: at(2), state: 'soldOut' },
				{ id: at(3), state: 'onSale' },
				{ id: at(4), state: 'draft', locked: true }
			]);
			const filters = { state: ['draft', 'soldOut'], locked: [false] } as const;
			yield* ada.PutOnSaleOnMany(chosenBy('spring', { search: '', filters }));
			expect(yield* ended('spring')).toMatchObject({
				done: 1,
				leftOut: [{ outcome: 'notNow', count: 1, records: [{ id: at(2) }] }]
			});
			expect(rule.asked).toEqual([at(1)]);
		})
	));

test('a run on a span and a text changes the records that it found, and no other', () =>
	run(
		Effect.gen(function* () {
			const { ada, stock, ended, directory } = yield* openMarket({ pace: { inATurn: 1 } });
			yield* stock([
				{ id: at(1), price: 100, label: '50 % off' },
				{ id: at(2), price: 119.5, label: 'Now 50 % OFF' },
				{ id: at(3), price: 120.5, label: '50 % off' },
				{ id: at(4), price: 110, label: '50 off' },
				{ id: at(5), price: 110, label: '' }
			]);
			const { answers } = directory;
			const raise = ada.UpdateProduct({ id: at(2), revision: 1, changes: { price: 500 } });
			let isRaised = false;
			directory.answers = (id) => {
				if (isRaised || rule.asked.length === 0) return answers(id);
				isRaised = true;
				return Effect.andThen(raise, answers(id));
			};
			const filters = { price: [{ from: 100, to: 120 }], label: [{ contains: '50 % off' }] };
			yield* ada.PutOnSaleOnMany(chosenBy('spring', { search: '', filters }));
			expect(yield* ended('spring')).toMatchObject({ done: 2, leftOut: [] });
			expect(rule.asked).toEqual([at(1), at(2)]);
			expect((yield* ada.ProductDetails({ id: at(2) }))?.record).toMatchObject({
				price: 500,
				state: 'onSale'
			});
		})
	));

test('a filter over a closed field starts no run, and it ends one whose person lost the field', () =>
	run(
		Effect.gen(function* () {
			const market = yield* openMarket();
			const { as, people, ended } = market;
			const bySecret = { search: '', filters: { secret: [false] } };
			const cy = yield* as('cy');
			expect(yield* told(cy.PutOnSaleOnMany(chosenBy('closed', bySecret)))).toEqual({
				_tag: 'FieldUnseen',
				field: 'secret'
			});
			yield* cy.PutOnSaleOnMany(chosenBy('closed', { ids: ['none'] }));
			yield* ended('closed', cy);
			yield* blocked(market);
			const bo = yield* as('bo');
			yield* bo.PutOnSaleOnMany(chosenBy('second', bySecret));
			people.set('bo', { id: 'bo', name: 'bo', role: 'clerk', lacks: [] });
			expect(yield* ended('second', bo)).toMatchObject({
				stands: { how: 'refused', reason: { _tag: 'FieldUnseen', field: 'secret' } },
				leftOut: []
			});
		})
	));

const unsold = { ...everything, lens: 'Unsold' };

test('a run on all of a lens changes its rows that the person sees, and no other', () =>
	run(
		Effect.gen(function* () {
			const { ada, as, stock, ended } = yield* openMarket();
			yield* stock([
				{ id: at(1) },
				{ id: at(2), state: 'soldOut' },
				{ id: at(3), secret: true },
				{ id: at(4), locked: true },
				{ id: at(5), locked: true, secret: true }
			]);
			const cy = yield* as('cy');
			yield* cy.PutOnSaleOnMany(chosenBy('seen', unsold));
			expect(yield* ended('seen', cy)).toMatchObject({
				done: 1,
				leftOut: [{ outcome: 'refused', count: 1, records: [{ id: at(4) }] }]
			});
			expect(rule.asked).toEqual([at(1), at(4)]);
			const count = yield* cy.ProductCount(unsold);
			expect(count).toBe(1);
			const locked = { ...unsold, filters: { locked: [false] } };
			expect(yield* told(ada.PutOnSaleOnMany(chosenBy('open', locked)))).toEqual({
				_tag: 'FieldUnseen',
				field: 'locked'
			});
		})
	));

test('a run on a lens that the person lacks never begins, and it stops when the lens is lost', () =>
	run(
		Effect.gen(function* () {
			const market = yield* openMarket();
			const { as, people, stock, ended } = market;
			yield* stock(some(2));
			const lacking = { id: 'bo', name: 'bo', role: 'seller', lacks: ['Market/MaySort'] } as const;
			const holding = { ...lacking, lacks: [] };
			const bo = yield* as('bo');
			people.set('bo', lacking);
			for (const lens of ['Unsold', 'Low'])
				expect(yield* told(bo.PutOnSaleOnMany(chosenBy('never', { ...unsold, lens })))).toEqual({
					_tag: 'LensMissing',
					lens
				});
			expect(yield* told(bo.PilasterRunAnswer({ id: 'never' }))).toEqual({
				_tag: 'PilasterRunMissing'
			});
			people.set('bo', holding);
			yield* blocked(market);
			yield* bo.PutOnSaleOnMany(chosenBy('second', unsold));
			people.set('bo', lacking);
			expect(yield* ended('second', bo)).toMatchObject({
				stands: { how: 'stopped', reason: { _tag: 'ListGone' } },
				done: 0,
				leftOut: []
			});
			expect(rule.asked).toEqual([at(1)]);
		})
	));

test('a run whose lens has another name since the last release says that its list is gone', () =>
	run(
		Effect.gen(function* () {
			const { ada, stock, ended, startedEarlier } = yield* openMarket();
			yield* stock(some(1));
			yield* startedEarlier({ id: 'old', chosen: { ...unsold, lens: 'Unsorted' } });
			expect(yield* ended('old')).toMatchObject({
				stands: { how: 'stopped', reason: { _tag: 'ListGone' } },
				done: 0
			});
			yield* ada.PutOnSaleOnMany(chosenBy('new', unsold));
			expect(yield* ended('new')).toMatchObject({ done: 1 });
		})
	));

test('a run reads all pages of a lens with the time of its first page', () =>
	run(
		Effect.gen(function* () {
			const { ada, stock, ended, time } = yield* openMarket({ pace: { read: 1 } });
			const HOUR = 3_600_000;
			const start = time.now();
			yield* stock(some(40).map(({ id }, index) => ({ id, price: start + (index - 1) * HOUR })));
			const heard: number[] = [];
			task.where = ({ now }) => {
				heard.push(now);
				Effect.runSync(time.jump('1 hour'));
				return { price: { lt: now } };
			};
			yield* ada.PutOnSaleOnMany(chosenBy('spring', unsold));
			const { done } = yield* ended('spring');
			const [, , planned = 0] = heard;
			expect(done).toBe(Math.ceil((planned - start) / HOUR) + 1);
			expect(done).toBeLessThan(40);
		})
	));

test('only the person who started a run reads and cancels it, with the sight of this moment', () =>
	run(
		Effect.gen(function* () {
			const { ada, as, people, stock, ended } = yield* openMarket();
			yield* stock([
				{ id: at(1), locked: true, secret: true },
				{ id: at(2), locked: true }
			]);
			yield* ada.PutOnSaleOnMany(chosenBy('spring'));
			expect((yield* ended('spring')).leftOut).toMatchObject([{ outcome: 'refused', count: 2 }]);
			const bo = yield* as('bo');
			const missing = { _tag: 'PilasterRunMissing' };
			expect(yield* told(bo.PilasterRunAnswer({ id: 'spring' }))).toEqual(missing);
			expect(yield* told(bo.PilasterCancelRun({ id: 'spring' }))).toEqual(missing);
			expect(yield* told(bo.PilasterRunAnswer({ id: 'never' }))).toEqual(missing);
			people.set('ada', { id: 'ada', name: 'ada', role: 'clerk', lacks: [] });
			expect(yield* ada.PilasterRunAnswer({ id: 'spring' })).toMatchObject({
				leftOut: [
					{ outcome: 'refused', count: 1, records: [{ id: at(2) }] },
					{ outcome: 'gone', text: null, rejection: null, count: 1, records: [] }
				],
				again: [at(2)]
			});
			people.set('ada', { id: 'ada', name: 'ada', role: 'seller', lacks: ['Market/MayOpen'] });
			expect(yield* ada.PilasterRunAnswer({ id: 'spring' })).toMatchObject({
				leftOut: [{ outcome: 'refused', text: null, rejection: null, count: 2, records: [] }],
				again: []
			});
		})
	));

test('a hidden id and an unknown id read the same', () =>
	run(
		Effect.gen(function* () {
			const { as, stock, ended } = yield* openMarket();
			yield* stock([{ id: at(1), secret: true }]);
			const cy = yield* as('cy');
			yield* cy.PutOnSaleOnMany(chosenBy('hidden', { ids: [at(1)] }));
			yield* cy.PutOnSaleOnMany(chosenBy('unknown', { ids: ['none'] }));
			const hidden = yield* ended('hidden', cy);
			expect(hidden.leftOut).toEqual([
				{ outcome: 'gone', text: null, rejection: null, count: 1, records: [] }
			]);
			const unknown = yield* ended('unknown', cy);
			expect(unknown).toEqual({ ...hidden, input: unknown.input });
		})
	));

test('a run that is canceled names 1,000 of the records it left, and a new run takes them', () =>
	run(
		Effect.gen(function* () {
			const { ada, stock, ended, rows } = yield* openMarket({ pace: { inATurn: 200 } });
			yield* stock(some(1500).map((product, index) => ({ ...product, locked: index === 0 })));
			yield* ada.PutOnSaleOnMany(chosenBy('spring'));
			yield* eventually(ada.PilasterRunAnswer({ id: 'spring' }), ({ done }) => done > 0);
			yield* ada.PilasterCancelRun({ id: 'spring' });
			const answer = yield* ended('spring');
			const left = 1499 - answer.done;
			expect(left).toBeGreaterThan(1000);
			expect(answer).toMatchObject({
				stands: { how: 'canceled', reason: null },
				leftOut: [
					{ outcome: 'refused', count: 1 },
					{ outcome: 'left', count: left }
				]
			});
			const lines = yield* rows.open('spring', left);
			expect(new Set(lines.map(({ input }) => input))).toEqual(new Set(['']));
			expect(answer.leftOut[1]?.records).toHaveLength(50);
			expect(answer.again).toHaveLength(1000);
			expect(answer.again).not.toContain(at(1));
			expect((yield* ada.PilasterPulse({ desk: null })).runs).toMatchObject([
				{ count: 1500, done: answer.done, left }
			]);
			yield* ada.PutOnSaleOnMany(chosenBy('rest', { ids: answer.again }));
			expect(yield* ended('rest')).toMatchObject({ done: 1000, leftOut: [] });
		})
	));

test('a start is refused by name for what it cannot take', () =>
	run(
		Effect.gen(function* () {
			const { tool, stock } = yield* openMarket();
			yield* stock(some(1));
			const refusal = (start: object) =>
				Effect.map(tool('ada', 'PutOnSaleOnMany', start), (answer) => JSON.stringify(answer));
			const many = some(1001).map(({ id }) => id);
			expect(yield* refusal(chosenBy('a', { ids: many }))).toContain(
				'An action takes at most 1,000 chosen records, and these are 1,001'
			);
			expect(yield* refusal(chosenBy('b', { ...everything, lense: 'Low' }))).toContain('lense');
			expect(yield* refusal(chosenBy('b', { ...everything, lens: 'Low' }))).toContain(
				'LensMissing'
			);
			expect(yield* refusal(chosenBy('c', { ids: [at(1)], lens: 'Low' }))).toContain('lens');
			expect(yield* refusal({ ...chosenBy('d'), lens: 'Low' })).toContain('lens');
			expect(yield* refusal(chosenBy('a/b'))).toContain('no slash');
			yield* Effect.sleep('200 millis');
			expect(rule.asked).toEqual([]);
		})
	));

test(
	'a run is canceled within 3 seconds, whatever it does',
	() =>
		run(
			Effect.gen(function* () {
				const market = yield* openMarket({ pace: { waits: [30, 30, 30] } });
				const { ada, ended, rows, directory } = market;
				const canceled = Effect.fn(function* (id: string) {
					yield* ada.PilasterCancelRun({ id });
					const took = yield* tookOf(ended(id));
					expect((yield* ended(id)).stands).toEqual({
						_tag: 'Ended',
						how: 'canceled',
						reason: null
					});
					return took;
				});
				yield* blocked(market);
				yield* ada.PutOnSaleOnMany(chosenBy('waits'));
				yield* eventually(rows.own('ada'), (own) => own.some(({ id }) => id === 'waits'));
				expect(yield* canceled('waits')).toBeLessThan(3000);
				expect(yield* canceled('first')).toBeLessThan(10_000);

				rule.hangs = () => false;
				rule.dies = () => true;
				yield* ada.PutOnSaleOnMany(chosenBy('dies', { ids: [at(2)] }));
				yield* eventually(rows.left('dies'), ({ wait }) => wait > 1);
				expect(yield* canceled('dies')).toBeLessThan(3000);

				const { answers } = directory;
				directory.answers = () => Effect.fail('It is away');
				yield* askedBy(market, ada.PutOnSaleOnMany(chosenBy('away')));
				expect(yield* canceled('away')).toBeLessThan(3000);
				directory.answers = () => Effect.never;
				yield* askedBy(market, ada.PutOnSaleOnMany(chosenBy('silent')));
				expect(yield* canceled('silent')).toBeLessThan(3000);
				directory.answers = answers;
			})
		),
	40_000
);

test.each([
	['fails', () => Effect.fail('It is away')],
	['never answers', () => Effect.never]
] as const)('a run waits for a directory that %s, and 7 days end it', (_, silence) =>
	run(
		Effect.gen(function* () {
			const market = yield* openMarket();
			const { ada, stock, ended, directory, time } = market;
			yield* stock(some(2));
			const { answers } = directory;
			directory.answers = silence;
			yield* askedBy(market, ada.PutOnSaleOnMany(chosenBy('spring')));
			yield* Effect.sleep('1500 millis');
			expect((yield* ada.PilasterRunAnswer({ id: 'spring' })).stands._tag).toBe('Waiting');
			directory.answers = answers;
			yield* time.jump('5 seconds');
			expect(yield* ended('spring')).toMatchObject({ stands: { how: 'done' }, done: 2 });

			directory.answers = silence;
			yield* askedBy(market, ada.PutOnSaleOnMany(chosenBy('summer')));
			yield* time.jump('8 days');
			expect(yield* tookOf(ended('summer'))).toBeLessThan(3000);
			expect((yield* ended('summer')).stands).toMatchObject({
				how: 'stopped',
				reason: { _tag: 'TookTooLong' }
			});
		})
	)
);

test('an id is good for one run', () =>
	run(
		Effect.gen(function* () {
			const { ada, as, stock, ended } = yield* openMarket();
			yield* stock(some(100));
			const start = chosenBy('spring', { ids: [at(1)] });
			yield* ada.PutOnSaleOnMany(start, { commandId: 'one' });
			yield* ada.PutOnSaleOnMany(start, { commandId: 'one' });
			const isTaken = { _tag: 'PilasterRunIdTaken', id: 'spring' };
			expect(yield* told(ada.PutOnSaleOnMany(chosenBy('spring')))).toEqual(isTaken);
			expect(yield* ended('spring')).toMatchObject({ done: 1, leftOut: [] });
			expect(yield* told(ada.PutOnSaleOnMany(chosenBy('spring')))).toEqual(isTaken);
			expect(rule.asked).toEqual([at(1)]);
			const bo = yield* as('bo');
			expect(yield* told(bo.PutOnSaleOnMany(chosenBy('spring')))).toEqual({
				_tag: 'PilasterRunNotYours',
				id: 'spring'
			});
		})
	));

const brokenTable = (page: () => Effect.Effect<never> | undefined) =>
	Layer.effect(
		RecordStore,
		Effect.map(RecordStore, (store) => ({
			...store,
			table: ((shape: never) =>
				Effect.map(store.table(shape), (table) => ({
					...table,
					page: (...asked: Parameters<typeof table.page>) =>
						Effect.suspend(() => page() ?? table.page(...asked))
				}))) as unknown as typeof store.table
		}))
	).pipe(Layer.provide(RecordStore.layerMemory));

test('rows that cannot be read end the run as failed after 4 attempts', () =>
	run(
		Effect.gen(function* () {
			let reads = 0;
			let answer: Effect.Effect<never> | undefined;
			const store = brokenTable(() => {
				reads += 1;
				return answer;
			});
			const { ada, stock, ended } = yield* openMarket({ store, pace: { ...quick, reading: 50 } });
			yield* stock(some(2));
			for (const [each, broken] of [
				['dies', Effect.die('A broken rule')],
				['hangs', Effect.never]
			] as const) {
				reads = 0;
				answer = broken;
				yield* ada.PutOnSaleOnMany(chosenBy(each));
				expect((yield* ended(each)).stands).toMatchObject({
					how: 'failed',
					reason: { _tag: 'Died' }
				});
				expect(reads).toBe(4);
			}
		})
	));

test('a run is canceled within 3 seconds while it reads its rows', () =>
	run(
		Effect.gen(function* () {
			let isReading = false;
			const store = brokenTable(() => {
				isReading = true;
				return Effect.never;
			});
			const { ada, ended } = yield* openMarket({ store });
			yield* ada.PutOnSaleOnMany(chosenBy('spring'));
			yield* eventually(
				Effect.sync(() => isReading),
				(reading) => reading
			);
			yield* ada.PilasterCancelRun({ id: 'spring' });
			expect(yield* tookOf(ended('spring'))).toBeLessThan(3000);
			expect((yield* ended('spring')).stands).toMatchObject({ how: 'canceled' });
		})
	));

test.each([
	['an action that is gone', { action: 'Discount' }],
	['a resource that is gone', { resource: 'Vouchers' }],
	['records it cannot read', { chosen: { lens: 'Unsold' } }],
	['an input it cannot read', { input: { price: 3 } }]
])('a release ends a run of an earlier one that has %s', (_, earlier) =>
	run(
		Effect.gen(function* () {
			const { ada, stock, ended, startedEarlier } = yield* openMarket();
			yield* stock(some(1));
			yield* startedEarlier({ id: 'spring', chosen: { ids: [at(1)] }, ...earlier });
			expect(yield* tookOf(ended('spring'))).toBeLessThan(10_000);
			expect(yield* ended('spring')).toMatchObject({
				stands: { how: 'stopped', reason: { _tag: 'ActionGone' } },
				done: 0
			});
			expect(yield* told(ada.PutOnSaleOnMany(chosenBy('spring')))).toMatchObject({
				_tag: 'PilasterRunIdTaken'
			});
		})
	)
);

test('Archive on many archives each record once', () =>
	run(
		Effect.gen(function* () {
			const { ada, stock, ended } = yield* openMarket();
			yield* stock(some(46));
			yield* ada.ArchiveProductOnMany({ id: 'old', chosen: everything });
			expect(yield* ended('old')).toMatchObject({ action: 'Archive', done: 46, leftOut: [] });
			for (const { id } of some(46)) {
				const found = yield* ada.ProductDetails({ id });
				expect(found?.history.map(({ title }) => title)).toEqual(['Archived', 'Created']);
			}
		})
	));

test('an action on many runs a command that an aggregate by hand takes', () =>
	run(
		Effect.gen(function* () {
			const { ada, openStall, ended } = yield* openMarket();
			yield* Effect.forEach(['n', 's'], openStall);
			yield* ada.CloseStallOnMany({ id: 'evening', chosen: { ids: ['n', 's', 'w'] } });
			expect(yield* ended('evening')).toMatchObject({
				resource: 'Stalls',
				done: 2,
				leftOut: [{ outcome: 'gone', count: 1 }]
			});
			expect((yield* ada.StallDetails({ id: 's' }))?.record).toMatchObject({ open: false });
		})
	));

test('a lens over an aggregate by hand has its rows, and a run on all of it takes them alone', () =>
	run(
		Effect.gen(function* () {
			const { ada, openStall, ended } = yield* openMarket();
			yield* Effect.forEach(['n', 's', 'w'], openStall);
			yield* ada.CloseStallOnMany({ id: 'noon', chosen: { ids: ['s'] } });
			yield* ended('noon');
			const lens = { ...everything, lens: 'OpenStalls' };
			expect(yield* ada.StallCount(lens)).toBe(2);
			yield* ada.CloseStallOnMany({ id: 'evening', chosen: lens });
			expect(yield* ended('evening')).toMatchObject({ done: 2, leftOut: [] });
			expect(yield* ada.StallCount(lens)).toBe(0);
		})
	));

test('a run at work says how many of its records are settled', () =>
	run(
		Effect.gen(function* () {
			const { ada, stock, ended } = yield* openMarket({ pace: { inATurn: 2 } });
			yield* stock(some(3));
			rule.hangs = ({ id }) => id === at(3);
			yield* ada.PutOnSaleOnMany(chosenBy('spring'));
			const answer = yield* eventually(
				ada.PilasterRunAnswer({ id: 'spring' }),
				({ done }) => done === 2
			);
			expect(answer.stands).toEqual({ _tag: 'Working', done: 2, total: 3, beside: 0 });
			yield* ada.PilasterCancelRun({ id: 'spring' });
			expect(yield* ended('spring')).toMatchObject({
				stands: { how: 'canceled' },
				done: 2,
				leftOut: [{ outcome: 'left', count: 1, records: [{ id: at(3) }] }]
			});
		})
	));

test('two servers on one database give a turn to one run at a time', () =>
	run(
		Effect.gen(function* () {
			const { client } = yield* postgres.emptyDatabase;
			const openServer = Effect.map(
				Layer.build(Layer.fresh(tablesAlone(client))),
				(context) => Context.get(context, RecordStore).runs
			);
			const servers = [yield* openServer, yield* openServer] as const;
			const names = ['a', 'b', 'c', 'd', 'e', 'f'];
			yield* Effect.forEach(names, (name) => servers[0].enter(name, started));
			let atWork = 0;
			const turns: string[] = [];
			const work = Effect.fn(function* (name: string, index: number) {
				const rows = servers[index % 2 === 0 ? 0 : 1];
				while (turns.length < 200) {
					const { ahead, taken } = yield* rows.turn(name);
					if (ahead > 0) continue;
					atWork += 1;
					expect(atWork).toBe(1);
					turns.push(name);
					yield* Effect.sleep('1 millis');
					atWork -= 1;
					yield* rows.leave(name, taken);
				}
			});
			yield* Effect.forEach(names, work, { concurrency: 'unbounded', discard: true });
			const often = names.map((name) => turns.filter((turn) => turn === name).length);
			expect(Math.min(...often)).toBeGreaterThan(20);
		})
	));

test('a run gets no turn while another server decides on the turn of another run', () =>
	run(
		Effect.gen(function* () {
			const { client } = yield* postgres.emptyDatabase;
			const openServer = Effect.map(
				Layer.build(Layer.fresh(tablesAlone(client))),
				(context) => Context.get(context, RecordStore).runs
			);
			const [one, other] = [yield* openServer, yield* openServer];
			const sql = Context.get(yield* Layer.build(client), SqlClient);
			const waiting = Effect.map(
				sql<{ count: number }>`SELECT count(*)::int AS count FROM pg_locks
					WHERE locktype = 'advisory' AND NOT granted
					AND database = (SELECT oid FROM pg_database WHERE datname = current_database())`,
				([found]) => found?.count ?? 0
			);
			yield* Effect.forEach([one, other], (rows) => rows.enter('first', started));
			yield* one.enter('second', started);
			yield* one.rest('first', 60);
			yield* sql`CREATE FUNCTION wait_for_the_test() RETURNS trigger LANGUAGE plpgsql AS
				'BEGIN PERFORM pg_advisory_xact_lock(42); RETURN NEW; END'`;
			yield* sql`CREATE TRIGGER held BEFORE UPDATE OF busy ON ${sql(`${PRODUCT_NAME}_runs`)} FOR EACH ROW
				WHEN (NEW.id = 'second' AND NEW.busy IS NOT NULL) EXECUTE FUNCTION wait_for_the_test()`;

			const held = yield* Deferred.make<void>();
			const released = yield* Deferred.make<void>();
			const holder = yield* sql
				.withTransaction(
					Effect.gen(function* () {
						yield* sql`SELECT pg_advisory_xact_lock(42)`;
						yield* Deferred.succeed(held, undefined);
						yield* Deferred.await(released);
					})
				)
				.pipe(Effect.forkChild);
			yield* Deferred.await(held);
			const second = yield* Effect.forkChild(one.turn('second'));
			yield* eventually(waiting, (count) => count === 1);
			yield* other.rest('first', 0);
			const first = yield* Effect.forkChild(other.turn('first'));
			yield* eventually(waiting, (count) => count === 2 || first.pollUnsafe() !== undefined);
			yield* Deferred.succeed(released, undefined);
			yield* Fiber.join(holder);
			expect(yield* Fiber.join(second)).toMatchObject({ ahead: 0, wait: 0 });
			expect(yield* Fiber.join(first)).toMatchObject({ ahead: 1, wait: 0 });
		})
	));

test('a server that stops in the middle of its commands spends no attempt of a record', () =>
	run(
		Effect.gen(function* () {
			const { client, store } = yield* postgres.emptyDatabase;
			const { runs: rows } = Context.get(yield* Layer.build(tablesAlone(client)), RecordStore);
			const server = yield* Scope.make();
			const { ada, stock } = yield* openMarket({ store, pace: quick }).pipe(
				Effect.provideService(Scope.Scope, server)
			);
			yield* stock(some(3));
			rule.hangs = () => true;
			yield* ada.PutOnSaleOnMany(chosenBy('spring'));
			yield* eventually(
				rows.open('spring', 9),
				(open) => open.length === 3 && open.every(({ tries, cut }) => tries === 1 && cut)
			);
			yield* Scope.close(server, Exit.void);
			const open = yield* rows.open('spring', 9);
			expect(open.map(({ id, tries, cut }) => ({ id, tries, cut }))).toEqual(
				some(3).map(({ id }) => ({ id, tries: 0, cut: false }))
			);
		})
	));

test('a server that stops while a run reads its rows spends no attempt of the run', () =>
	run(
		Effect.gen(function* () {
			let isReading = false;
			const store = brokenTable(() => {
				isReading = true;
				return Effect.never;
			});
			const server = yield* Scope.make();
			const { ada, rows } = yield* openMarket({ store }).pipe(
				Effect.provideService(Scope.Scope, server)
			);
			yield* ada.PutOnSaleOnMany(chosenBy('spring'));
			yield* eventually(
				Effect.sync(() => isReading),
				(reading) => reading
			);
			yield* Scope.close(server, Exit.void);
			expect(yield* rows.begin('spring', quick.waits)).toBe(1);
		})
	));

test('the panel starts, reads and cancels a run through its source', () =>
	run(
		Effect.gen(function* () {
			const market = yield* openMarket();
			yield* blocked(market);
			const { runs } = yield* market.panelOf('ada');
			if (!runs) return expect.unreachable('The Api serves runs');
			const chosen = { ids: [at(2)] };
			yield* runs.start(Sell, { id: 'spring', chosen, input: { campaign: 'Spring' } });
			yield* runs.start(Sell, { id: 'spring', chosen, input: { campaign: 'Spring' } });
			expect((yield* runs.answer('spring')).stands).toEqual({ _tag: 'Waiting', before: 1 });
			yield* runs.cancel('spring');
			expect((yield* market.ended('spring')).stands).toMatchObject({ how: 'canceled' });
			const missing = yield* Effect.flip(runs.answer('never'));
			expect(missing).toMatchObject({
				_tag: 'Rejected',
				rejection: { _tag: 'PilasterRunMissing' }
			});
		})
	));

test('a panel that a person opened over http cancels a run', () =>
	run(
		Effect.gen(function* () {
			const market = yield* openMarket();
			yield* blocked(market);
			const { runs } = yield* market.panelOf('ada');
			if (!runs) return expect.unreachable('The Api serves runs');
			yield* runs.start(Sell, {
				id: 'spring',
				chosen: { ids: [at(2)] },
				input: { campaign: 'Spring' }
			});
			yield* withoutRandomUuid(() => runs.cancel('spring'));
			expect((yield* market.ended('spring')).stands).toMatchObject({ how: 'canceled' });
		})
	));

const PARTS = [
	['aggregates', 'PilasterRun'],
	['policies', 'PilasterRunBegins'],
	['sagas', 'PilasterRunWork'],
	['rewrites', 'PilasterForgetRun'],
	['queries', 'PilasterRunAnswer'],
	['queries', 'PilasterResult'],
	['aggregates', 'PilasterImports'],
	['aggregates', 'PilasterImportPart'],
	['decisions', 'PilasterImportRows'],
	['rewrites', 'PilasterEmptyPart'],
	['queries', 'PilasterImportCheck'],
	['queries', 'PilasterImportLeft'],
	['aggregates', 'PilasterDesk'],
	['compactions', 'PilasterKeepDesk'],
	['policies', 'PilasterTidyDesk'],
	['rewrites', 'PilasterForgetDesk'],
	['aggregates', 'PilasterNoticeMarks'],
	['compactions', 'PilasterKeepNoticeMarks'],
	['rewrites', 'PilasterForgetNoticeMarks'],
	['aggregates', 'PilasterTeam'],
	['decisions', 'PilasterShareViews'],
	['compactions', 'PilasterKeepTeam'],
	['policies', 'PilasterTidyTeam'],
	['queries', 'PilasterPulse'],
	['queries', 'PilasterSearch'],
	['queries', 'PilasterLinkPast'],
	['sagas', 'PilasterOldNotices']
] as const;
const lacking = (part: string, name: string) =>
	`lacks ${name}. Add what Records.all returned to the model: ${part}: [...resources.${part}]`;

describe.each(PARTS)('a model that lacks of the %s its %s', (part, name) => {
	const missing = lacking(part, name);

	test('is refused with an action on many', () => {
		expect(() => connectWithout('some', name)).toThrow(
			new RegExp(
				`^\\S+OnMany starts a run in the background, and the model of SmallerApi ${escaped(missing)}$`
			)
		);
	});

	test('is refused without an action on many', () => {
		expect(() => connectWithout('none', name)).toThrow(`The model of SmallerApi ${missing}`);
	});
});

test('a model with an import that lacks each other part of Records.all is refused', () => {
	expect(() => connectWithout('import', ...PARTS.map(([, name]) => name))).toThrow(
		/^\S+Import starts a run in the background, and the model of SmallerApi lacks /
	);
});

test('a model connects with all parts of Records.all, and with none of them', () => {
	expect(() => connectWithout('none')).not.toThrow();
	expect(() => connectWithout('none', ...PARTS.map(([, name]) => name))).not.toThrow();
});

test.each([
	['aggregates', 'PilasterRun', ['PilasterRunBegins', 'PilasterForgetRun', 'PilasterImportRows']],
	['sagas', 'PilasterRunWork', []],
	['sagas', 'PilasterOldNotices', []],
	['aggregates', 'PilasterImportPart', ['PilasterEmptyPart', 'PilasterImportRows']],
	['aggregates', 'PilasterDesk', ['PilasterTidyDesk', 'PilasterKeepDesk', 'PilasterForgetDesk']],
	['aggregates', 'PilasterNoticeMarks', ['PilasterKeepNoticeMarks', 'PilasterForgetNoticeMarks']],
	['aggregates', 'PilasterTeam', ['PilasterTidyTeam', 'PilasterKeepTeam', 'PilasterShareViews']]
] as const)(
	'a server whose model lacks of the %s its %s says at its start what to add',
	(part, name, others) =>
		run(
			Effect.gen(function* () {
				yield* serveWithout();
				const exit = yield* Effect.exit(serveWithout(name, ...others));
				expect(Exit.isFailure(exit) && Cause.pretty(exit.cause)).toContain(
					`The model of this server ${lacking(part, name)}`
				);
			})
		)
);

test('a server with no part of Records.all starts, and a notice says what to add', () =>
	run(
		Effect.gen(function* () {
			const exit = yield* Effect.exit(sendWithoutParts);
			expect(Exit.isFailure(exit) && Cause.pretty(exit.cause)).toContain(
				`The model of this server ${lacking('sagas', 'PilasterOldNotices')}`
			);
		})
	));
