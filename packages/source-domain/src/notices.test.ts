import * as Cause from 'effect/Cause';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Layer from 'effect/Layer';
import * as Logger from 'effect/Logger';
import * as RpcMiddleware from 'effect/rpc/RpcMiddleware';
import * as Schedule from 'effect/Schedule';
import * as Scope from 'effect/Scope';
import { SqlClient } from 'effect/sql/SqlClient';
import { afterAll, beforeAll, describe, expect, expectTypeOf, test } from 'vitest';
import { PRODUCT_NAME, type NoticeOpens } from '#repo/core/internal';
import { newKey } from './notice-keys.ts';
import type { NoticeRows } from './notice-rows.ts';
import type { Notice } from './notices.ts';
import { layerPostgres } from './postgres.ts';
import { RecordStore } from './store.ts';
import { writingTo } from './testing/log.ts';
import { startPostgres } from './testing/postgres.ts';
import { MayList, MayReport, openReports, Records, type OpenReports } from './testing/reports.ts';

const scope = Scope.makeUnsafe();
let postgres: Effect.Success<typeof startPostgres>;
beforeAll(async () => {
	postgres = await Effect.runPromise(Effect.provideService(startPostgres, Scope.Scope, scope));
}, 120_000);
afterAll(() => Effect.runPromise(Scope.close(scope, Exit.void)));

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

type Client = OpenReports['ada'];

const some = <A>(count: number, make: (index: number) => A) =>
	Array.from({ length: count }, (_, index) => make(index));
const sending = ({ here, time }: Pick<OpenReports, 'here' | 'time'>, notice: Notice) =>
	Effect.andThen(
		here(Effect.flatMap(Records.Notices, (notices) => notices.send(notice))),
		time.jump('1 milli')
	);
const refusalOf = (reports: OpenReports, notice: Notice) =>
	Effect.map(Effect.exit(sending(reports, notice)), (exit) =>
		Exit.isFailure(exit) ? Cause.pretty(exit.cause) : 'sent'
	);
const pulseOf = (client: Client) => client.PilasterPulse({ desk: null, notices: true });
const bellOf = (client: Client) =>
	Effect.map(pulseOf(client), ({ notices }) => ({
		unread: notices?.unread,
		texts: notices?.list?.map(({ text }) => text)
	}));
const keysOf = (client: Client) =>
	Effect.map(pulseOf(client), ({ notices }) => (notices?.list ?? []).map(({ key }) => key));
const unreadOf = (client: Client) =>
	Effect.map(client.PilasterPulse({ desk: null }), ({ notices }) => notices?.unread);

const NOTHING = { unread: 0, texts: [] };
const HELLO = 'The report is due on Friday';

interface Seams {
	readonly notices?: (rows: NoticeRows) => Partial<NoticeRows>;
	readonly asks?: (table: string) => void;
}
const bound = ({ add, newest, dropFor, dropBefore, forget }: NoticeRows): NoticeRows => ({
	add,
	newest,
	dropFor,
	dropBefore,
	forget
});
const storeWith = <E, R>(store: Layer.Layer<RecordStore, E, R>, { notices, asks }: Seams) =>
	Layer.effect(
		RecordStore,
		Effect.map(RecordStore, (rows) =>
			RecordStore.of({
				...rows,
				notices: { ...bound(rows.notices), ...notices?.(rows.notices) },
				table: (shape) =>
					Effect.map(rows.table(shape), (opened) => ({
						...opened,
						all: (...asked) => {
							asks?.(shape.name);
							return opened.all(...asked);
						}
					}))
			})
		)
	).pipe(Layer.provide(store));

const inPostgres = Effect.gen(function* () {
	const { client } = yield* postgres.emptyDatabase;
	const context = yield* Layer.build(client);
	const database: typeof client = Layer.succeedContext(context);
	return { store: layerPostgres(database), sql: yield* Effect.provide(SqlClient, context) };
});

describe.each([
	['memory', Effect.succeed({ store: RecordStore.layerMemory })],
	['Postgres', Effect.suspend(() => inPostgres)]
] as const)('a notice in %s', (_, base) => {
	const open = Effect.flatMap(base, ({ store }) => openReports({ store }));

	test('to one person reaches this person alone', () =>
		run(
			Effect.gen(function* () {
				const reports = yield* open;
				yield* sending(reports, { id: 'due', to: { person: 'ada' }, text: HELLO });
				expect(yield* bellOf(reports.ada)).toEqual({ unread: 1, texts: [HELLO] });
				for (const other of ['bo', 'cy']) {
					const client = yield* reports.as(other);
					expect(yield* bellOf(client)).toEqual(NOTHING);
					expect(JSON.stringify(yield* pulseOf(client))).not.toContain(HELLO);
				}
			})
		));

	test('to a right reaches everybody who holds it at the moment they look', () =>
		run(
			Effect.gen(function* () {
				const reports = yield* open;
				const bo = yield* reports.as('bo');
				yield* sending(reports, { id: 'due', to: MayReport, text: HELLO });
				expect(yield* bellOf(bo)).toEqual({ unread: 1, texts: [HELLO] });
				reports.change('bo', { lacks: ['MayReport'] });
				expect(yield* bellOf(bo)).toEqual(NOTHING);
				expect(yield* unreadOf(bo)).toBe(0);
				expect(yield* bellOf(reports.ada)).toEqual({ unread: 1, texts: [HELLO] });
				reports.change('bo', { lacks: [] });
				expect(yield* bellOf(bo)).toEqual({ unread: 1, texts: [HELLO] });
			})
		));

	test('about a record stays away from a person who does not see the record or may not open it', () =>
		run(
			Effect.gen(function* () {
				const reports = yield* open;
				yield* reports.stock([{ id: 'mug' }, { id: 'vault', secret: true }]);
				for (const id of ['mug', 'vault', 'missing'])
					yield* sending(reports, {
						id,
						to: MayReport,
						text: `Look at ${id}`,
						opens: { resourceName: 'Products', id }
					});
				const cy = yield* reports.as('cy');
				expect(yield* bellOf(reports.ada)).toEqual({
					unread: 2,
					texts: ['Look at vault', 'Look at mug']
				});
				expect(yield* bellOf(cy)).toEqual({ unread: 1, texts: ['Look at mug'] });
				reports.change('cy', { lacks: ['MayOpen'] });
				expect(yield* bellOf(cy)).toEqual(NOTHING);
				expect(yield* unreadOf(cy)).toBe(0);
			})
		));

	test('that opens a lens reaches the people who may use the lens', () =>
		run(
			Effect.gen(function* () {
				const reports = yield* open;
				for (const lens of ['Low', 'Costly'])
					yield* sending(reports, {
						id: lens,
						to: MayReport,
						text: lens,
						opens: { resourceName: 'Products', lens }
					});
				const cy = yield* reports.as('cy');
				expect(yield* bellOf(reports.ada)).toEqual({ unread: 2, texts: ['Costly', 'Low'] });
				expect(yield* bellOf(cy)).toEqual({ unread: 1, texts: ['Low'] });
				reports.change('cy', { lacks: ['MayList'] });
				expect(yield* bellOf(cy)).toEqual(NOTHING);
			})
		));

	test('says what it opens, and tells its text, its time and that it is new', () =>
		run(
			Effect.gen(function* () {
				const reports = yield* open;
				yield* reports.stock([{ id: 'mug' }]);
				const opened: ReadonlyArray<Notice['opens']> = [
					undefined,
					{ page: 'Stocktaking' },
					{ resourceName: 'Products', id: 'mug' },
					{ resourceName: 'Letters', id: 'a-1', unchecked: true }
				];
				const before = reports.time.now();
				for (const [index, opens] of opened.entries())
					yield* sending(reports, {
						id: `${index}`,
						to: MayList,
						text: `${index}`,
						...(opens && { opens })
					});
				const { notices } = yield* pulseOf(reports.ada);
				expect(
					notices?.list?.map(({ text, opens, isUnread }) => ({ text, opens, isUnread }))
				).toEqual([
					{ text: '3', opens: { resourceName: 'Letters', id: 'a-1' }, isUnread: true },
					{ text: '2', opens: { resourceName: 'Products', id: 'mug' }, isUnread: true },
					{ text: '1', opens: { page: 'Stocktaking' }, isUnread: true },
					{ text: '0', opens: undefined, isUnread: true }
				] satisfies ReadonlyArray<{
					text: string;
					opens: NoticeOpens | undefined;
					isUnread: true;
				}>);
				for (const { at } of notices?.list ?? []) {
					expect(at).toBeGreaterThanOrEqual(before);
					expect(at).toBeLessThanOrEqual(reports.time.now());
				}
			})
		));

	test('sent twice with one id is there once, with the text of the first', () =>
		run(
			Effect.gen(function* () {
				const reports = yield* open;
				yield* sending(reports, { id: 'due', to: MayReport, text: HELLO });
				yield* sending(reports, { id: 'due', to: MayReport, text: 'Another text' });
				expect(yield* bellOf(reports.ada)).toEqual({ unread: 1, texts: [HELLO] });
			})
		));

	test('read or removed on one device is read or removed on the other', () =>
		run(
			Effect.gen(function* () {
				const reports = yield* open;
				const [laptop, phone] = [reports.ada, yield* reports.as('ada')];
				const bo = yield* reports.as('bo');
				for (const id of ['one', 'two', 'three'])
					yield* sending(reports, { id, to: MayReport, text: id });
				const [three = '', two = ''] = yield* keysOf(laptop);
				yield* laptop.PilasterMarkNotices({ id: 'ada', as: 'read', keys: [three] });
				yield* laptop.PilasterMarkNotices({ id: 'ada', as: 'removed', keys: [two] });
				const { notices } = yield* pulseOf(phone);
				expect(notices).toMatchObject({
					unread: 1,
					list: [
						{ text: 'three', isUnread: false },
						{ text: 'one', isUnread: true }
					]
				});
				expect(yield* unreadOf(phone)).toBe(1);
				yield* phone.PilasterMarkNotices({ id: 'ada', as: 'removed', keys: [three] });
				yield* phone.PilasterMarkNotices({ id: 'ada', as: 'read', keys: [two] });
				expect(yield* bellOf(laptop)).toEqual({ unread: 1, texts: ['one'] });
				expect(yield* bellOf(bo)).toEqual({ unread: 3, texts: ['three', 'two', 'one'] });
			})
		));

	test('that arrives while a person marks all as read stays unread', () =>
		run(
			Effect.gen(function* () {
				const reports = yield* open;
				yield* sending(reports, { id: 'one', to: MayReport, text: 'one' });
				const keys = yield* keysOf(reports.ada);
				yield* sending(reports, { id: 'two', to: MayReport, text: 'two' });
				yield* reports.ada.PilasterMarkNotices({ id: 'ada', as: 'read', keys });
				expect(yield* pulseOf(reports.ada)).toMatchObject({
					notices: {
						unread: 1,
						list: [
							{ text: 'two', isUnread: true },
							{ text: 'one', isUnread: false }
						]
					}
				});
			})
		));

	test('leaves the desk as it was read, and the marks stay out of the answer', () =>
		run(
			Effect.gen(function* () {
				const reports = yield* open;
				yield* sending(reports, { id: 'one', to: MayReport, text: 'one' });
				const { desk } = yield* pulseOf(reports.ada);
				const keys = yield* keysOf(reports.ada);
				yield* reports.ada.PilasterMarkNotices({ id: 'ada', as: 'read', keys });
				const later = yield* reports.ada.PilasterPulse({ desk: desk?.revision ?? null });
				expect(later).toEqual({
					runs: [],
					desk: null,
					notices: { unread: 0 },
					person: expect.objectContaining({ id: 'ada' })
				});
				expect((yield* pulseOf(reports.ada)).desk).toEqual(desk);
			})
		));

	test('to a person goes when the server forgets this person', () =>
		run(
			Effect.gen(function* () {
				const reports = yield* open;
				yield* sending(reports, { id: 'due', to: { person: 'ada' }, text: HELLO });
				yield* sending(reports, { id: 'all', to: MayReport, text: 'all' });
				const keys = yield* keysOf(reports.ada);
				yield* reports.ada.PilasterMarkNotices({ id: 'ada', as: 'read', keys });
				expect(yield* unreadOf(reports.ada)).toBe(0);
				yield* reports.here(Records.Desk.forget('ada'));
				expect(yield* bellOf(reports.ada)).toEqual({ unread: 1, texts: ['all'] });
			})
		));

	test('counts to 100 and no further', { timeout: 60_000 }, () =>
		run(
			Effect.gen(function* () {
				const reports = yield* open;
				yield* Effect.forEach(
					some(99, (index) => index),
					(index) => sending(reports, { id: `${index}`, to: MayReport, text: `${index}` }),
					{ concurrency: 10 }
				);
				expect(yield* unreadOf(reports.ada)).toBe(99);
				for (const index of some(51, (at) => 100 + at))
					yield* sending(reports, { id: `${index}`, to: MayReport, text: `${index}` });
				expect(yield* unreadOf(reports.ada)).toBe(100);
				expect((yield* pulseOf(reports.ada)).notices?.list).toHaveLength(150);
			})
		)
	);

	test.each(['hides', 'removed'] as const)(
		'to one person stays among 1,000 newer ones to a right that this person %s',
		(why) =>
			run(
				Effect.gen(function* () {
					const reports = yield* open;
					const cy = yield* reports.as('cy');
					const isRemoved = why === 'removed';
					yield* reports.stock([{ id: 'vault', secret: true }]);
					yield* sending(reports, { id: 'refund', to: { person: 'cy' }, text: HELLO });
					yield* sending(reports, { id: 'older', to: MayReport, text: 'older' });
					const { notices } = yield* reports.here(RecordStore);
					yield* Effect.forEach(
						some(1000, (index) => index),
						(index) =>
							notices.add({
								id: `${index}`,
								at: reports.time.now(),
								to: { right: MayReport.key },
								text: `${index}`,
								opens: isRemoved ? null : { resourceName: 'Products', id: 'vault' }
							}),
						{ concurrency: 20, discard: true }
					);
					if (isRemoved) {
						const listed = (yield* pulseOf(cy)).notices?.list ?? [];
						expect(listed).toHaveLength(1001);
						const keys = listed.flatMap(({ key, text }) => (text === HELLO ? [] : [key]));
						yield* cy.PilasterMarkNotices({ id: 'cy', as: 'removed', keys });
					}
					const texts = isRemoved ? ['older', HELLO] : [HELLO];
					expect(yield* bellOf(cy)).toEqual({ unread: texts.length, texts });
					expect(yield* unreadOf(cy)).toBe(texts.length);
				})
			),
		60_000
	);

	test(
		'of 5,000 is looked for among the newest 1,000, with one statement per resource',
		() =>
			run(
				Effect.gen(function* () {
					const asked: string[] = [];
					const { store } = yield* base;
					const reports = yield* openReports({
						store: storeWith(store, { asks: (table) => asked.push(table) })
					});
					yield* reports.stock(some(1000, (index) => ({ id: `p-${index}` })));
					const { notices } = yield* reports.here(RecordStore);
					const now = reports.time.now();
					yield* Effect.forEach(
						some(5000, (index) => index),
						(index) =>
							notices.add({
								id: `${index}`,
								at: now - 5000 + index,
								to: { right: MayReport.key },
								text: `${index}`,
								opens: { resourceName: 'Products', id: `p-${index % 1000}` }
							}),
						{ concurrency: 20, discard: true }
					);
					yield* unreadOf(reports.ada);
					asked.length = 0;
					expect(yield* unreadOf(reports.ada)).toBe(100);
					expect(asked).toEqual(['Products']);
					const list = (yield* pulseOf(reports.ada)).notices?.list ?? [];
					expect(list).toHaveLength(1000);
					expect([list[0]?.text, list.at(-1)?.text]).toEqual(['4999', '4000']);
				})
			),
		60_000
	);
});

test('one id that two servers send at the same moment is one notice', () =>
	run(
		Effect.gen(function* () {
			const { store } = yield* inPostgres;
			const servers = [yield* openReports({ store }), yield* openReports({ store })];
			yield* Effect.forEach(
				some(40, (index) => index),
				(index) =>
					sending(servers[index % 2]!, {
						id: `event-${index >> 1}`,
						to: MayReport,
						text: `event ${index >> 1}`
					}),
				{ concurrency: 'unbounded' }
			);
			expect((yield* bellOf(servers[0]!.ada)).unread).toBe(20);
		})
	));

test('a notice that names something the model lacks fails, and the sentence names it', () =>
	run(
		Effect.gen(function* () {
			const reports = yield* openReports();
			const notice = { id: 'due', to: MayReport, text: HELLO };
			class MayFly extends RpcMiddleware.Service<MayFly>()('MayFly') {}
			expect(yield* refusalOf(reports, { ...notice, to: MayFly })).toContain(
				'The notice due goes to the right MayFly, and no resource, action, lens or work of Records.all asks for it'
			);
			expect(
				yield* refusalOf(reports, { ...notice, opens: { resourceName: 'Product', id: 'mug' } })
			).toContain('The notice due opens Product, and Records.all got no resource with this name');
			expect(
				yield* refusalOf(reports, { ...notice, opens: { resourceName: 'Products', lens: 'High' } })
			).toContain('The notice due opens the lens High, and Products has none with this id');
			const both = { resourceName: 'Products', id: 'mug', lens: 'Low' };
			expectTypeOf(both).not.toExtend<NonNullable<Notice['opens']>>();
			expect(yield* refusalOf(reports, { ...notice, opens: both as never })).toContain(
				'The notice due opens id and lens. Give opens exactly one of id, lens and page'
			);
			expect(yield* refusalOf(reports, { ...notice, text: ' ' })).toContain(
				'The notice due has no text'
			);
			expect(yield* refusalOf(reports, { ...notice, id: '' })).toContain(
				'An id of a notice has 1 to 500 characters'
			);
			expect(yield* refusalOf(reports, { ...notice, to: { person: '' } })).toContain(
				'The notice due goes to a person without an id'
			);
			expect(yield* bellOf(reports.ada)).toEqual(NOTHING);
		})
	));

test('a text of more than 200 letters ends with an ellipsis', () =>
	run(
		Effect.gen(function* () {
			const reports = yield* openReports();
			yield* sending(reports, { id: 'exact', to: MayReport, text: '🍵'.repeat(200) });
			yield* sending(reports, { id: 'long', to: MayReport, text: '🍵'.repeat(201) });
			expect((yield* bellOf(reports.ada)).texts).toEqual([
				`${'🍵'.repeat(199)}…`,
				'🍵'.repeat(200)
			]);
		})
	));

test.each([
	['fail', Effect.die(new Error('no table of notices')), 'no table of notices'],
	['give no answer', Effect.never, 'TimeoutError']
] as const)('a pulse answers the runs and the desk while the notices %s', (_, newest, logged) =>
	run(
		Effect.gen(function* () {
			const reports = yield* openReports({
				store: storeWith(RecordStore.layerMemory, { notices: () => ({ newest: () => newest }) })
			});
			const lines: string[] = [];
			const pulse = yield* Effect.provide(
				pulseOf(reports.ada),
				Logger.layer([writingTo(lines)])
			).pipe(Effect.timeout('10 seconds'));
			expect(pulse).toMatchObject({ runs: [], desk: { pins: null, views: [] } });
			expect(pulse).not.toHaveProperty('notices');
			expect(lines.join('\n')).toContain(logged);
		})
	)
);

test('a person marks at most 1,000 notices at once, and only their own', () =>
	run(
		Effect.gen(function* () {
			const reports = yield* openReports();
			yield* sending(reports, { id: 'one', to: MayReport, text: 'one' });
			const read = (id: string, keys: readonly string[]) =>
				Effect.exit(reports.ada.PilasterMarkNotices({ id, as: 'read', keys }));
			const keys = yield* keysOf(reports.ada);
			const others = some(1001, () => newKey('right', reports.time.now()));
			for (const refused of [read('ada', others), read('ada', ['mug']), read('bo', keys)])
				expect(Exit.isFailure(yield* refused)).toBe(true);
			expect(yield* unreadOf(reports.ada)).toBe(1);
			expect(yield* unreadOf(yield* reports.as('bo'))).toBe(1);
		})
	));

test('a notice that is older than 2,000 marks goes for good, and one to the person alone stays', () =>
	run(
		Effect.gen(function* () {
			const { ada, time, ...reports } = yield* openReports();
			yield* sending({ ...reports, time }, { id: 'mine', to: { person: 'ada' }, text: 'mine' });
			for (const id of ['one', 'two', 'three'])
				yield* sending({ ...reports, time }, { id, to: MayReport, text: id });
			const [three = '', two = '', one = ''] = yield* keysOf(ada);
			const mark = (as: 'read' | 'removed', keys: readonly string[]) =>
				ada.PilasterMarkNotices({ id: 'ada', as, keys });
			const readOthers = (count: number) =>
				mark(
					'read',
					some(count, () => newKey('right', time.now()))
				);
			yield* mark('removed', [one]);
			yield* mark('read', [two, three]);
			yield* readOthers(1000);
			yield* readOthers(998);
			expect(yield* bellOf(ada)).toEqual({ unread: 1, texts: ['three', 'two', 'mine'] });
			yield* readOthers(1);
			expect(yield* bellOf(ada)).toEqual({ unread: 1, texts: ['three', 'mine'] });
			yield* mark('read', [one, two]);
			expect(yield* bellOf(ada)).toEqual({ unread: 1, texts: ['three', 'mine'] });
		})
	));

const linkOf = (client: Client) =>
	Effect.map(pulseOf(client), ({ notices }) =>
		notices?.list?.map(({ text, opens }) => ({ text, opens }))
	);

test('a work that is ready tells the person who started it, and nobody else', () =>
	run(
		Effect.gen(function* () {
			const reports = yield* openReports();
			yield* reports.stock([{ id: 'mug' }]);
			yield* reports.ada.StockText({ id: 'count', of: 'all' });
			yield* reports.ended('count');
			yield* reports.settled(unreadOf(reports.ada), (unread) => unread === 1);
			expect(yield* linkOf(reports.ada)).toEqual([
				{ text: 'Count the stock is ready.', opens: { run: 'count' } }
			]);
			expect(yield* bellOf(yield* reports.as('bo'))).toEqual(NOTHING);
			yield* reports.time.jump('8 days');
			expect(yield* linkOf(reports.ada)).toEqual([
				{ text: 'Count the stock is ready.', opens: undefined }
			]);
		})
	));

test('a run on many records tells its end when it took more than ten seconds', () =>
	run(
		Effect.gen(function* () {
			const reports = yield* openReports();
			const { ada, directory, time } = reports;
			yield* reports.stock([{ id: 'mug' }, { id: 'cap' }, { id: 'pen' }]);
			const archive = Effect.fnUntraced(function* (id: string, ids: readonly string[]) {
				directory.isAway = true;
				yield* ada.ArchiveProductOnMany({ id, chosen: { ids } });
				yield* reports.settled(reports.rows.own('ada'), (own) => own.some((row) => row.id === id));
			});
			yield* archive('quick', ['pen']);
			directory.isAway = false;
			yield* reports.ended('quick');
			yield* archive('slow', ['mug', 'cap', 'gone']);
			yield* time.jump('11 seconds');
			directory.isAway = false;
			yield* reports.ended('slow');
			yield* archive('stopped', ['mug']);
			yield* time.jump('11 seconds');
			yield* ada.PilasterCancelRun({ id: 'stopped' });
			directory.isAway = false;
			yield* reports.ended('stopped');
			yield* reports.settled(unreadOf(ada), (unread) => unread !== 0);
			yield* Effect.sleep('300 millis');
			expect((yield* bellOf(ada)).texts).toEqual(['Archive 3 products: 2 done, 1 left out.']);
		})
	));

test('a run ends when its notice cannot be sent, and the log says so', () =>
	run(
		Effect.gen(function* () {
			const reports = yield* openReports({
				store: storeWith(RecordStore.layerMemory, {
					notices: () => ({ add: () => Effect.die(new Error('no table of notices')) })
				})
			});
			yield* reports.ada.StockText({ id: 'count', of: 'all' });
			expect(yield* reports.ended('count')).toMatchObject({ how: 'done' });
			yield* Effect.sync(() => reports.heard.join('\n')).pipe(
				Effect.repeat({
					until: (heard) => heard.includes('Nobody tells that the run count has ended'),
					schedule: Schedule.spaced('50 millis')
				}),
				Effect.timeout('30 seconds')
			);
		})
	));

test('a server opens the table of notices on a database that an older release wrote', () =>
	run(
		Effect.gen(function* () {
			const { store, sql } = yield* inPostgres;
			const reports = yield* openReports({ store });
			yield* reports.stock([{ id: 'mug' }]);
			yield* sql`DROP TABLE IF EXISTS ${sql(`${PRODUCT_NAME}_notices`)}`;
			const later = yield* openReports({ store });
			expect(yield* unreadOf(later.ada)).toBe(0);
		})
	));
