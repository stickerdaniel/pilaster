import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Layer from 'effect/Layer';
import * as Schedule from 'effect/Schedule';
import * as Scope from 'effect/Scope';
import { SqlClient } from 'effect/sql/SqlClient';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import type { DeskChange } from '#repo/core/internal';
import { openMarket, rule } from './testing/market.ts';
import { layerOneProcess } from './testing/one-process.ts';
import { startPostgres, tablesIn } from './testing/postgres.ts';

const scope = Scope.makeUnsafe();
let postgres: Effect.Success<typeof startPostgres>;
beforeAll(async () => {
	postgres = await Effect.runPromise(Effect.provideService(startPostgres, Scope.Scope, scope));
}, 120_000);
afterAll(() => Effect.runPromise(Scope.close(scope, Exit.void)));

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

const eventually = <A, E>(ask: Effect.Effect<A, E>, isThere: (found: A) => boolean) =>
	ask.pipe(
		Effect.repeat({ until: isThere, schedule: Schedule.spaced('20 millis') }),
		Effect.timeout('30 seconds')
	);
const told = <A, E>(ask: Effect.Effect<A, E>) =>
	Effect.map(Effect.flip(ask), (failure) => JSON.parse(JSON.stringify(failure)) as unknown);
const some = <A>(count: number, make: (index: number) => A) =>
	Array.from({ length: count }, (_, index) => make(index));

const pin = (entry: string, before: string | null = null): DeskChange => ({
	_tag: 'Pin',
	entry,
	before
});
const unpin = (entry: string): DeskChange => ({ _tag: 'Unpin', entry });
const start = (...pins: readonly string[]): DeskChange => ({ _tag: 'StartPins', pins });
const viewOf = (id: string, search = '', resource = 'Products') => ({
	id,
	name: `View ${id}`,
	resource,
	search,
	filters: { state: ['draft', 'onSale'], locked: [false], supplierId: [null] },
	sort: { by: 'name', descending: true }
});
const keep = (...view: Parameters<typeof viewOf>): DeskChange => ({
	_tag: 'KeepView',
	view: viewOf(...view)
});
const drop = (id: string): DeskChange => ({ _tag: 'DropView', id });

type Market = Effect.Success<ReturnType<typeof openMarket>>;
type Client = Market['ada'];

const arrangeAs =
	(client: Client, id: string) =>
	(...changes: readonly DeskChange[]) =>
		client.PilasterArrange({ id, changes });
const deskOn = (client: Client, desk: string | null = null) =>
	Effect.map(client.PilasterPulse({ desk }), (pulse) => pulse.desk);

const pace = { command: 60_000 };

const openPostgres = Effect.gen(function* () {
	const { client } = yield* postgres.emptyDatabase;
	const context = yield* Layer.build(client);
	const database: typeof client = Layer.succeedContext(context);
	const sql = Context.get(context, SqlClient);
	const market = yield* openMarket({
		pace,
		store: tablesIn(database),
		host: layerOneProcess.pipe(Layer.provide(database), Layer.orDie)
	});
	const placesOf = (text: string) =>
		Effect.gen(function* () {
			const tables = yield* sql<{ name: string }>`SELECT tablename AS name FROM pg_tables
				WHERE schemaname = current_schema()`;
			const found = yield* Effect.forEach(tables, ({ name }) =>
				Effect.map(
					sql`SELECT 1 FROM ${sql(name)} AS line WHERE line::text LIKE ${`%${text}%`} LIMIT 1`,
					({ length }) => (length > 0 ? [name] : [])
				)
			);
			return found.flat();
		});
	const eventsOf = (id: string) =>
		Effect.map(
			sql<{ count: number }>`SELECT count(*)::int AS count FROM alchemy_domain_objects
				WHERE object LIKE ${`%.PilasterDeskAggregate/${id}`} AND key LIKE 'event:%'`,
			([found]) => found?.count ?? 0
		);
	return { ...market, placesOf, eventsOf };
});

const isNowhere = (places: readonly string[]) => places.length === 0;

describe.each([
	['memory', Effect.suspend(() => openMarket({ pace }))],
	['Postgres', Effect.suspend((): Effect.Effect<Market, unknown, Scope.Scope> => openPostgres)]
] as const)('a desk in %s', (_, open) => {
	test('keeps the pins of two devices that pin at the same moment, and shows both on each', () =>
		run(
			Effect.gen(function* () {
				const { as } = yield* open;
				const [laptop, phone] = [yield* as('ada'), yield* as('ada')];
				yield* Effect.all(
					[arrangeAs(laptop, 'ada')(pin('Products')), arrangeAs(phone, 'ada')(pin('Stalls'))],
					{ concurrency: 'unbounded' }
				);
				const [here, there] = [yield* deskOn(laptop), yield* deskOn(phone)];
				expect([...(here?.pins ?? [])].sort()).toEqual(['Products', 'Stalls']);
				expect(there).toEqual(here);
			})
		));

	test('takes the first pins once, whichever of two changes of the first day arrives first', () =>
		run(
			Effect.gen(function* () {
				const { as } = yield* open;
				const [laptop, phone] = [yield* as('ada'), yield* as('ada')];
				const first = start('Products', 'Stalls', 'overview');
				yield* Effect.all(
					[
						arrangeAs(laptop, 'ada')(first, unpin('Stalls')),
						arrangeAs(phone, 'ada')(first, pin('Orders'))
					],
					{ concurrency: 'unbounded' }
				);
				expect((yield* deskOn(laptop))?.pins).toEqual(['Products', 'overview', 'Orders']);
				yield* arrangeAs(phone, 'ada')(unpin('Products'), unpin('overview'), unpin('Orders'));
				yield* arrangeAs(phone, 'ada')(first);
				expect((yield* deskOn(phone))?.pins).toEqual([]);
			})
		));

	test('puts a pin before another, takes it away, and tells an empty menu from an untouched one', () =>
		run(
			Effect.gen(function* () {
				const { ada } = yield* open;
				const arrange = arrangeAs(ada, 'ada');
				expect((yield* deskOn(ada))?.pins).toBeNull();
				yield* arrange(pin('Products'), pin('Stalls'), pin('overview', 'Stalls'));
				expect((yield* deskOn(ada))?.pins).toEqual(['Products', 'overview', 'Stalls']);
				yield* arrange(pin('Stalls', 'Products'), unpin('overview'));
				expect((yield* deskOn(ada))?.pins).toEqual(['Stalls', 'Products']);
				yield* arrange(unpin('Stalls'), unpin('Products'));
				expect((yield* deskOn(ada))?.pins).toEqual([]);
			})
		));

	test('gives a saved view back as it was sent, and a view that is saved again keeps its place', () =>
		run(
			Effect.gen(function* () {
				const { ada } = yield* open;
				const arrange = arrangeAs(ada, 'ada');
				yield* arrange(keep('drafts', 'lamp'), keep('sold'));
				yield* arrange(keep('drafts', 'chair'));
				expect((yield* deskOn(ada))?.views).toEqual([viewOf('drafts', 'chair'), viewOf('sold')]);
				yield* arrange(drop('drafts'));
				expect((yield* deskOn(ada))?.views).toEqual([viewOf('sold')]);
			})
		));

	test('refuses a change by another person, with one answer whether the desk exists', () =>
		run(
			Effect.gen(function* () {
				const { as, ada, deskOf, people } = yield* open;
				yield* arrangeAs(ada, 'ada')(pin('Products'), keep('drafts', 'lamp'));
				const held = yield* deskOf('ada');
				const cy = people.get('cy');
				if (!cy) throw new Error('cy is missing');
				people.set('Ada', { ...cy, id: 'Ada' });
				for (const other of [yield* as('bo'), yield* as('cy'), yield* as('Ada')]) {
					const existing = yield* told(arrangeAs(other, 'ada')(unpin('Products')));
					const missing = yield* told(arrangeAs(other, 'nobody-has-this')(unpin('Products')));
					expect(existing).toEqual({ _tag: 'PilasterDeskOfAnother' });
					expect(missing).toEqual(existing);
					const { pins, views } = (yield* deskOn(other)) ?? {};
					expect({ pins, views }).toEqual({ pins: null, views: [] });
				}
				expect(yield* deskOf('ada')).toEqual(held);
			})
		));

	test('is absent from the answer while the tab holds its revision', () =>
		run(
			Effect.gen(function* () {
				const { ada } = yield* open;
				yield* arrangeAs(ada, 'ada')(pin('Products'));
				const { revision = '' } = (yield* deskOn(ada)) ?? {};
				expect(yield* deskOn(ada, revision)).toBeNull();
				yield* arrangeAs(ada, 'ada')(pin('Stalls'));
				const next = yield* deskOn(ada, revision);
				expect(next?.pins).toEqual(['Products', 'Stalls']);
				expect(yield* deskOn(ada, next?.revision)).toBeNull();
			})
		));

	test('keeps a pin and a view without the right to itself, and shows them again with the right', () =>
		run(
			Effect.gen(function* () {
				const { ada, people } = yield* open;
				const person = people.get('ada');
				if (!person) throw new Error('ada is missing');
				yield* arrangeAs(ada, 'ada')(
					pin('Products'),
					pin('Products/calendar'),
					pin('Products/list/Drafts'),
					pin('overview'),
					keep('drafts'),
					keep('places', '', 'Elsewhere')
				);
				const whole = yield* deskOn(ada);
				people.set('ada', { ...person, lacks: ['Market/MayList'] });
				const less = yield* deskOn(ada, whole?.revision);
				expect(less).toMatchObject({
					pins: ['overview'],
					views: [viewOf('places', '', 'Elsewhere')]
				});
				expect(JSON.stringify(less)).not.toContain('Products');
				people.set('ada', person);
				expect(yield* deskOn(ada, less?.revision)).toEqual(whole);
			})
		));

	test('refuses the 31st pin and the 201st view with a sentence, and takes the next after one left', () =>
		run(
			Effect.gen(function* () {
				const { ada, deskOf } = yield* open;
				const arrange = arrangeAs(ada, 'ada');
				yield* arrange(...some(30, (at) => pin(`page-${at}`)));
				yield* arrange(...some(200, (at) => keep(`view-${at}`)));
				const full = yield* deskOf('ada');
				expect(full.views).toHaveLength(200);
				expect(yield* told(arrange(pin('page-30')))).toEqual({
					_tag: 'PilasterDeskFull',
					reason: 'A menu holds at most 30 pins. Remove one first'
				});
				expect(yield* told(arrange(keep('view-200')))).toEqual({
					_tag: 'PilasterDeskFull',
					reason: 'A person saves at most 200 views. Remove one first'
				});
				expect(yield* deskOf('ada')).toEqual(full);
				yield* arrange(pin('page-29', 'page-0'), keep('view-0', 'lamp'));
				yield* arrange(unpin('page-0'), pin('page-30'), drop('view-1'), keep('view-200'));
				const next = yield* deskOf('ada');
				expect([next.pins?.at(-1), next.views.at(-1)?.id]).toEqual(['page-30', 'view-200']);
			})
		));

	test('has all of 20 views and 20 pins that arrive at once while it folds', () =>
		run(
			Effect.gen(function* () {
				const { ada, deskOf } = yield* open;
				const arrange = arrangeAs(ada, 'ada');
				const names = some(20, (at) => `at-${String(at).padStart(2, '0')}`);
				yield* Effect.all(
					names.flatMap((name) => [arrange(keep(name, `text ${name}`)), arrange(pin(name))]),
					{ concurrency: 'unbounded' }
				);
				const isWhole = Effect.map(deskOf('ada'), ({ pins, views }) => {
					expect([...(pins ?? [])].sort()).toEqual(names);
					expect(views.map(({ id }) => id).sort()).toEqual(names);
				});
				yield* isWhole;
				yield* Effect.repeat(isWhole, { times: 10, schedule: Schedule.spaced('50 millis') });
			})
		));

	test('is empty after the person was forgotten, and the desk of another person stays', () =>
		run(
			Effect.gen(function* () {
				const { as, ada, deskOf, forget } = yield* open;
				const bo = yield* as('bo');
				yield* arrangeAs(ada, 'ada')(pin('Products'), keep('drafts', 'lamp'));
				yield* arrangeAs(bo, 'bo')(pin('Stalls'), keep('sold', 'chair'));
				const { revision = '' } = (yield* deskOn(ada)) ?? {};
				yield* forget('ada');
				expect(yield* deskOf('ada')).toEqual({ pins: null, views: [] });
				expect(yield* deskOn(ada, revision)).toMatchObject({ pins: null, views: [] });
				expect(yield* deskOf('bo')).toEqual({ pins: ['Stalls'], views: [viewOf('sold', 'chair')] });
				yield* forget('somebody-without-a-desk');
			})
		));

	test('stands beside the own runs, and each run names how many stand before it', () =>
		run(
			Effect.gen(function* () {
				const { as, ada, stock, ended } = yield* open;
				const bo = yield* as('bo');
				yield* stock([{ id: 'lamp' }]);
				rule.hangs = () => true;
				const start = (client: Client, id: string) =>
					client.PutOnSaleOnMany({ id, chosen: { ids: ['lamp'] }, campaign: id });
				const runsOf = (client: Client) =>
					Effect.map(client.PilasterPulse({ desk: null }), ({ runs }) => runs);
				const standing = (client: Client, id: string) =>
					Effect.map(runsOf(client), (runs) => runs.find((run) => run.id === id)?.stands);
				yield* start(ada, 'first');
				yield* eventually(standing(ada, 'first'), (stands) => stands?._tag === 'Working');
				yield* start(bo, 'second');
				yield* eventually(standing(bo, 'second'), (stands) => stands?._tag === 'Waiting');
				yield* start(ada, 'third');
				yield* eventually(standing(ada, 'third'), (stands) => stands?._tag === 'Waiting');
				expect(yield* runsOf(bo)).toEqual([
					{
						id: 'second',
						resource: 'Products',
						action: 'PutOnSale',
						began: expect.any(Number),
						count: 1,
						done: 0,
						left: 0,
						stands: { _tag: 'Waiting', before: 1 }
					}
				]);
				expect(yield* runsOf(ada)).toMatchObject([
					{ id: 'third', stands: { _tag: 'Waiting', before: 2 } },
					{ id: 'first', stands: { _tag: 'Working', done: 0, total: 1, beside: 2 } }
				]);
				expect(yield* runsOf(yield* as('cy'))).toEqual([]);
				const all = [
					[bo, 'second'],
					[ada, 'third'],
					[ada, 'first']
				] as const;
				for (const [client, id] of all) yield* client.PilasterCancelRun({ id });
				rule.hangs = () => false;
				for (const [client, id] of all) yield* ended(id, client);
				const [last] = yield* runsOf(bo);
				expect(last).toMatchObject({
					count: 1,
					done: 0,
					stands: { _tag: 'Ended', how: 'canceled', reason: null }
				});
			})
		));
});

test('a query for the pulse that names a person is refused', () =>
	run(
		Effect.gen(function* () {
			const { tool } = yield* openMarket();
			const answer = yield* tool('bo', 'PilasterPulse', { desk: null, id: 'ada' });
			expect(answer).toMatchObject({ isFailure: true });
		})
	));

test.each([
	['a word it does not know', { _tag: 'Paint', entry: 'Products' }],
	['a field it does not know', { ...pin('Products'), color: 'red' }],
	['a pin without a name', pin('')],
	['31 first pins', start(...some(31, (at) => `page-${at}`))],
	['a view longer than 10,000 characters', keep('long', 'a'.repeat(10_000))],
	['a view with a field it does not know', { ...keep('drafts'), html: '<b>' }],
	[
		'a filter that is no list',
		{ _tag: 'KeepView', view: { ...viewOf('drafts'), filters: { state: 'draft' } } }
	],
	['201 changes in one command', some(201, () => pin('Products'))]
])('a desk refuses %s', (_, sent) =>
	run(
		Effect.gen(function* () {
			const { tool, deskOf } = yield* openMarket();
			const answer = yield* tool('ada', 'PilasterArrange', { id: 'ada', changes: [sent].flat() });
			expect(answer).toMatchObject({ isFailure: true });
			expect(yield* deskOf('ada')).toEqual({ pins: null, views: [] });
		})
	)
);

test('a panel arranges the desk and reads it through its source', () =>
	run(
		Effect.gen(function* () {
			const { panelOf } = yield* openMarket();
			const { arrange, pulse } = yield* panelOf('ada');
			if (!arrange || !pulse) throw new Error('The source lacks the desk');
			yield* arrange('ada', [pin('Products'), keep('drafts', 'lamp')], 'own');
			const { desk } = yield* pulse({ desk: null });
			expect(desk).toMatchObject({ pins: ['Products'], views: [viewOf('drafts', 'lamp')] });
			expect(yield* pulse({ desk: desk?.revision ?? null })).toEqual({
				runs: [],
				desk: null,
				notices: { unread: 0 },
				person: expect.objectContaining({ id: 'ada' })
			});
			expect(yield* told(arrange('bo', [pin('Products')], 'other'))).toMatchObject({
				_tag: 'Rejected',
				rejection: { _tag: 'PilasterDeskOfAnother' }
			});
		})
	));

test('a change that arrives twice counts once, and takes back nothing from another device', () =>
	run(
		Effect.gen(function* () {
			const { ada, panelOf } = yield* openMarket();
			const { arrange } = yield* panelOf('ada');
			if (!arrange) throw new Error('The source lacks the desk');
			const step = [start('Products'), pin('Stalls')];
			yield* arrange('ada', step, 'step');
			yield* arrangeAs(ada, 'ada')(unpin('Stalls'));
			yield* arrange('ada', step, 'step');
			expect((yield* deskOn(ada))?.pins).toEqual(['Products']);
		})
	));

describe('the database of a desk', () => {
	test('holds fewer than 100 events after 300 changes, and the desk is the same', () =>
		run(
			Effect.gen(function* () {
				const { ada, deskOf, eventsOf } = yield* openPostgres;
				const arrange = arrangeAs(ada, 'ada');
				yield* arrange(pin('Products'), pin('Stalls'), keep('drafts', 'lamp'));
				yield* Effect.forEach(
					some(299, (at) => at),
					(at) => arrange(at % 2 === 0 ? pin('overview', 'Stalls') : unpin('overview')),
					{ discard: true }
				);
				expect(yield* eventually(eventsOf('ada'), (count) => count < 100)).toBeGreaterThan(0);
				expect(yield* deskOf('ada')).toEqual({
					pins: ['Products', 'overview', 'Stalls'],
					views: [viewOf('drafts', 'lamp')]
				});
			})
		));

	test('has no text of a view that was removed, saved again, or came and went in one command', () =>
		run(
			Effect.gen(function* () {
				const { ada, deskOf, placesOf } = yield* openPostgres;
				const arrange = arrangeAs(ada, 'ada');
				yield* arrange(
					pin('Products'),
					keep('kept', 'KeptText'),
					keep('removed', 'RemovedText'),
					keep('again', 'EarlierText')
				);
				expect(yield* placesOf('RemovedText')).not.toEqual([]);
				expect(yield* placesOf('EarlierText')).not.toEqual([]);
				for (const [changes, text] of [
					[[drop('removed')], 'RemovedText'],
					[[keep('again', 'LaterText')], 'EarlierText'],
					[[keep('brief', 'BriefText'), pin('Stalls'), drop('brief')], 'BriefText']
				] as const) {
					yield* arrange(...changes);
					yield* eventually(placesOf(text), isNowhere);
				}
				expect(yield* placesOf('KeptText')).not.toEqual([]);
				expect(yield* deskOf('ada')).toEqual({
					pins: ['Products', 'Stalls'],
					views: [viewOf('kept', 'KeptText'), viewOf('again', 'LaterText')]
				});
			})
		));

	test('has no text of the views of a person who was forgotten', () =>
		run(
			Effect.gen(function* () {
				const { as, ada, forget, placesOf } = yield* openPostgres;
				const bo = yield* as('bo');
				yield* arrangeAs(ada, 'ada')(keep('drafts', 'AdaText'), pin('AdaPin'));
				yield* arrangeAs(bo, 'bo')(keep('drafts', 'BoText'));
				yield* forget('ada');
				for (const text of ['AdaText', 'AdaPin']) yield* eventually(placesOf(text), isNowhere);
				expect(yield* placesOf('BoText')).not.toEqual([]);
			})
		));
});
