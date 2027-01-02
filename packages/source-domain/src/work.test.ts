import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Latch from 'effect/Latch';
import * as Schema from 'effect/Schema';
import * as Scope from 'effect/Scope';
import * as Stream from 'effect/Stream';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { Attachment } from '#repo/core';
import { PRODUCT_NAME } from '#repo/core/internal';
import {
	PilasterResultClosed,
	PilasterRunIdTaken,
	PilasterRunMissing,
	PilasterRunNotYours,
	RecordStore
} from './index.ts';
import { eventually } from './testing/erasing.ts';
import {
	csvOf,
	lineOf,
	makeStorage,
	MayReport,
	openReports,
	Products,
	Records,
	Suppliers,
	type OpenReports,
	type Running
} from './testing/reports.ts';
import { startPostgres } from './testing/postgres.ts';
import { makeTimeAt } from './testing/time.ts';

const scope = Scope.makeUnsafe();
let postgres: Effect.Success<typeof startPostgres>;
beforeAll(async () => {
	postgres = await Effect.runPromise(Effect.provideService(startPostgres, Scope.Scope, scope));
}, 120_000);
afterAll(() => Effect.runPromise(Scope.close(scope, Exit.void)));

const AGAIN_AT_ONCE = { waits: [0.05, 0.05, 0.05] };
const COSTS = Array.from({ length: 160 }, (_, index) => 900_000 + index);
const SHELF = COSTS.map((cost, index) => ({ id: `p-${1000 + index}`, cost, stock: index }));

const Counted = Schema.Struct({ rows: Schema.Int, cost: Schema.Int, costs: Schema.String });
const counted = (run: Running) =>
	run.step(
		'counted',
		Counted,
		Stream.runFold(
			run.rows(Products),
			() => ({ rows: 0, cost: 0, costs: '' }),
			(sum, { cost }) => ({
				rows: sum.rows + 1,
				cost: sum.cost + (cost ?? 0),
				costs: `${sum.costs} ${cost ?? ''}`
			})
		)
	);

describe.each([
	{ name: 'memory', storeOf: () => Effect.succeed(RecordStore.layerMemory) },
	{
		name: 'Postgres',
		storeOf: () => Effect.map(postgres.emptyDatabase, ({ store }) => store)
	}
])('a work over $name', ({ storeOf }) => {
	const run = <A, E>(
		given: Omit<NonNullable<Parameters<typeof openReports>[0]>, 'storage' | 'store'>,
		scenario: (
			reports: OpenReports & { readonly storage: ReturnType<typeof makeStorage> }
		) => Effect.Effect<A, E, Scope.Scope>
	) =>
		Effect.runPromise(
			Effect.scoped(
				Effect.gen(function* () {
					const storage = makeStorage();
					const reports = yield* openReports({ ...given, storage, store: yield* storeOf() });
					return yield* scenario({ ...reports, storage });
				})
			)
		);

	test('a clerk gets no value that is hidden from them in the text, the file or a step, and a seller gets each', () =>
		run(
			{
				does: {
					text: Effect.fnUntraced(function* (_, run) {
						const { rows, cost } = yield* counted(run);
						const lines = yield* Stream.runCollect(run.rows(Products).pipe(Stream.map(lineOf)));
						return `${rows} products cost ${cost}\n${lines.join('')}`;
					})
				}
			},
			({ as, ended, stock, rows, storage }) =>
				Effect.gen(function* () {
					yield* stock([...SHELF, { id: 'kept-back', cost: 1, secret: true }]);
					for (const [person, count] of [
						['cy', 160],
						['ada', 161]
					] as const) {
						const client = yield* as(person);
						yield* client.StockText({ id: `text-${person}`, of: 'all' });
						yield* client.StockFile({ id: `file-${person}`, of: 'all' });
						expect(yield* ended(`text-${person}`, client)).toEqual({ how: 'done', reason: null });
						expect(yield* ended(`file-${person}`, client)).toEqual({ how: 'done', reason: null });
						const text = yield* client.PilasterResult({ id: `text-${person}` });
						const file = yield* client.PilasterResult({ id: `file-${person}` });
						expect(text).toMatchObject({ _tag: 'Text' });
						expect(file).toMatchObject({ _tag: 'File', name: 'stock.csv', type: 'text/csv' });
						const written = storage.texts().at(-1) ?? '';
						const texts = [
							text?._tag === 'Text' ? text.text : '',
							written,
							(yield* rows.answer(`text-${person}`, 'counted')) ?? ''
						];
						expect(texts[0]).toContain(`${count} products`);
						expect(written.trim().split('\n')).toHaveLength(count);
						for (const held of texts)
							expect(COSTS.filter((cost) => held.includes(String(cost)))).toEqual(
								person === 'ada' ? COSTS : []
							);
						expect(written.includes('kept-back')).toBe(person === 'ada');
					}
				})
		));

	test('the rows come by their id and in full over several pages, narrowed by a filter', () =>
		run(
			{
				pace: { read: 7 },
				does: {
					text: Effect.fnUntraced(function* (_, run) {
						const ids = yield* Stream.runCollect(
							Stream.map(run.rows(Products, { stock: [{ from: 1, to: 3 }] }), ({ id }) => id)
						);
						const all = yield* Stream.runCollect(Stream.map(run.rows(Products), ({ id }) => id));
						return `${ids.join(' ')} of ${all.join(' ')}`;
					})
				}
			},
			({ ada, ended, stock }) =>
				Effect.gen(function* () {
					yield* stock(SHELF.slice(0, 21));
					yield* ada.StockText({ id: 'some', of: 'all' });
					yield* ended('some');
					expect(yield* ada.PilasterResult({ id: 'some' })).toEqual({
						_tag: 'Text',
						text: `p-1001 p-1002 p-1003 of ${SHELF.slice(0, 21)
							.map(({ id }) => id)
							.join(' ')}`
					});
				})
		));

	test('a filter over a field that is hidden from the person ends the work and names the field', () =>
		run(
			{
				does: {
					text: (_, run) =>
						Effect.as(Stream.runDrain(run.rows(Products, { cost: [{ from: 900_001 }] })), 'read')
				}
			},
			({ as, ended, stock }) =>
				Effect.gen(function* () {
					yield* stock(SHELF.slice(0, 3));
					const cy = yield* as('cy');
					yield* cy.StockText({ id: 'asks', of: 'all' });
					expect(yield* ended('asks', cy)).toEqual({
						how: 'refused',
						reason: { _tag: 'FieldUnseen', field: 'cost' }
					});
					expect(yield* cy.PilasterResult({ id: 'asks' })).toBeNull();
				})
		));

	test.concurrent.each(['MayOpen', 'MayList', 'MayReport', 'SignedIn'])(
		'a person without the right %s gets no row, and the work is stopped',
		(right) => {
			let read = 0;
			return run(
				{
					does: {
						text: (_, run) =>
							Effect.as(
								Stream.runForEach(run.rows(Products), () => Effect.sync(() => void (read += 1))),
								'read'
							)
					}
				},
				({ ada, change, directory, ended, rows, settled, stock }) =>
					Effect.gen(function* () {
						yield* stock(SHELF.slice(0, 3));
						directory.isAway = true;
						yield* ada.StockText({ id: 'closed', of: 'all' });
						change('ada', { lacks: [right] });
						directory.isAway = false;
						yield* settled(rows.ended('closed'), Boolean, '20 seconds');
						change('ada', { lacks: [] });
						expect(yield* ended('closed')).toEqual({
							how: 'stopped',
							reason: { _tag: 'RightGone' }
						});
						expect(read).toBe(0);
					})
			);
		}
	);

	test('the person who started it opens the result, and nobody else opens it', () =>
		run({}, ({ ada, as, ended, stock }) =>
			Effect.gen(function* () {
				yield* stock(SHELF.slice(0, 2));
				yield* ada.StockText({ id: 'text', of: 'all' });
				yield* ada.StockFile({ id: 'file', of: 'all' });
				const bo = yield* as('bo');
				for (const id of ['text', 'file']) expect(yield* ended(id)).toMatchObject({ how: 'done' });
				for (const id of ['text', 'file']) {
					expect(yield* ada.PilasterResult({ id })).not.toBeNull();
					expect(yield* Effect.flip(bo.PilasterResult({ id }))).toEqual(new PilasterRunMissing());
				}
				expect(yield* Effect.flip(ada.PilasterResult({ id: 'nothing' }))).toEqual(
					new PilasterRunMissing()
				);
				expect(yield* Effect.flip(ada.StockText({ id: 'file', of: 'all' }))).toEqual(
					new PilasterRunIdTaken({ id: 'file' })
				);
				expect(yield* Effect.flip(bo.StockText({ id: 'file', of: 'all' }))).toEqual(
					new PilasterRunNotYours({ id: 'file' })
				);
				yield* ada.ArchiveProductOnMany({ id: 'many', chosen: { ids: ['p-1000'] } });
				yield* ended('many');
				expect(yield* Effect.flip(ada.PilasterResult({ id: 'many' }))).toEqual(
					new PilasterRunMissing()
				);
			})
		));

	test.each<{
		readonly lost: string;
		readonly right: string | null;
		readonly open: readonly string[];
	}>([
		{ lost: 'MayReport', right: 'MayReport', open: [] },
		{ lost: 'MayOpen', right: null, open: ['suppliers', 'nothing'] },
		{ lost: 'MayList', right: null, open: ['nothing'] }
	])(
		'without the right $lost a result opens only when nothing that it was read from needs it, and all open with it',
		({ lost, right, open }) =>
			run(
				{
					does: {
						text: ({ of }, run) =>
							Effect.gen(function* () {
								if (of === 'both') yield* Stream.runDrain(run.rows(Products));
								if (of !== 'nothing') yield* Stream.runDrain(run.rows(Suppliers));
								return `The text of ${of}`;
							})
					}
				},
				({ ada, change, ended, stock }) =>
					Effect.gen(function* () {
						yield* stock(SHELF.slice(0, 2));
						const texts = ['both', 'suppliers', 'nothing'];
						for (const of of texts) yield* ada.StockText({ id: of, of });
						yield* ada.StockFile({ id: 'file', of: 'all' });
						const ids = ['file', ...texts];
						for (const id of ids) expect(yield* ended(id)).toMatchObject({ how: 'done' });
						const opened = Effect.forEach(ids, (id) =>
							ada.PilasterResult({ id }).pipe(Effect.catch(Effect.succeed))
						);
						const told = Effect.map(ada.PilasterPulse({ desk: null }), ({ runs }) =>
							ids.map((id) => runs.find((own) => own.id === id)?.result?._tag)
						);
						const before = yield* opened;
						expect(before.map((found) => found?._tag)).toEqual(['File', 'Text', 'Text', 'Text']);
						expect(yield* told).toEqual(['File', 'Text', 'Text', 'Text']);
						change('ada', { lacks: [lost] });
						expect(yield* opened).toEqual(
							ids.map((id, index) =>
								open.includes(id) ? before[index] : new PilasterResultClosed({ right })
							)
						);
						expect(yield* told).toEqual(ids.map((id) => (open.includes(id) ? 'Text' : 'Closed')));
						change('ada', { lacks: [] });
						expect(yield* opened).toEqual(before);
						expect(yield* told).toEqual(['File', 'Text', 'Text', 'Text']);
					})
			)
	);

	test.concurrent.each(['MayReport', 'MayOpen', 'MayList'])(
		'the right %s ends after the last row, and the work leaves no file',
		(right) =>
			run(
				{
					does: {
						file: (_, run) =>
							Effect.succeed(
								csvOf(
									run
										.rows(Products)
										.pipe(
											Stream.map(lineOf),
											Stream.encodeText,
											Stream.concat(Stream.fromEffect(Effect.never))
										)
								)
							)
					}
				},
				({ ada, change, ended, rows, settled, stock, storage }) =>
					Effect.gen(function* () {
						yield* stock(SHELF.slice(0, 2));
						yield* ada.StockFile({ id: 'cut', of: 'all' });
						yield* settled(
							Effect.sync(() => storage.state.uploads.length),
							Boolean
						);
						change('ada', { lacks: [right] });
						yield* settled(rows.ended('cut'), Boolean, '20 seconds');
						change('ada', { lacks: [] });
						expect(yield* ended('cut')).toEqual({ how: 'stopped', reason: { _tag: 'RightGone' } });
						expect(yield* ada.PilasterResult({ id: 'cut' })).toBeNull();
						expect(storage.files.size).toBe(0);
					})
			)
	);

	test('it says how far it is, and a person stops it within three seconds', () =>
		run(
			{
				does: {
					text: (_, run) =>
						Effect.andThen(
							run.progress(12.7, 40),
							Effect.forever(Effect.andThen(run.progress(13.2, 40), Effect.sleep('50 millis')))
						)
				}
			},
			({ ada, ended, settled }) =>
				Effect.gen(function* () {
					yield* ada.StockText({ id: 'endless', of: 'all' });
					const { stands, input } = yield* settled(
						ada.PilasterRunAnswer({ id: 'endless' }),
						({ stands }) => stands._tag === 'Working' && stands.done > 0
					);
					expect(input).toEqual({ of: 'all' });
					expect(stands).toEqual({ _tag: 'Working', done: 13, total: 40, beside: 0 });
					const [own] = (yield* ada.PilasterPulse({ desk: null })).runs;
					expect(own).toMatchObject({ action: 'StockText', count: null, done: 0, left: 0, stands });
					const from = Date.now();
					yield* ada.PilasterCancelRun({ id: 'endless' });
					expect(yield* ended('endless')).toEqual({ how: 'canceled', reason: null });
					expect(Date.now() - from).toBeLessThan(3000);
				})
		));

	test('a count without an end stands at the largest one that fits, and the person still reads their runs', () =>
		run(
			{ does: { text: (_, run) => Effect.andThen(run.progress(1, 1 / 0), Effect.never) } },
			({ ada, settled }) =>
				Effect.gen(function* () {
					yield* ada.StockText({ id: 'odd', of: 'all' });
					const { runs } = yield* settled(
						ada.PilasterPulse({ desk: null }),
						({ runs: [own] }) => own?.stands._tag === 'Working' && own.stands.done > 0
					);
					expect(runs).toMatchObject([{ stands: { done: 1, total: 2 ** 31 - 1 } }]);
				})
		));

	test('one work runs at a time, and an action on many goes beside it', () =>
		run(
			{
				does: {
					text: ({ of }, run) =>
						of === 'long' ? Effect.andThen(run.progress(1, 2), Effect.never) : Effect.succeed(of)
				}
			},
			({ ada, as, ended, settled, stock }) =>
				Effect.gen(function* () {
					yield* stock(SHELF.slice(0, 2));
					yield* ada.StockText({ id: 'long', of: 'long' });
					yield* settled(
						ada.PilasterRunAnswer({ id: 'long' }),
						({ stands }) => stands._tag === 'Working'
					);
					const bo = yield* as('bo');
					yield* bo.StockText({ id: 'short', of: 'short' });
					yield* ada.ArchiveProductOnMany({ id: 'many', chosen: { ids: ['p-1000'] } });
					expect(yield* ended('many')).toMatchObject({ how: 'done' });
					expect((yield* bo.PilasterRunAnswer({ id: 'short' })).stands).toEqual({
						_tag: 'Waiting',
						before: 1
					});
					yield* ada.PilasterCancelRun({ id: 'long' });
					expect(yield* ended('short', bo)).toMatchObject({ how: 'done' });
				})
		));

	test('a work whose attempt died waits behind the one that took its turn', () => {
		const broken = Latch.makeUnsafe(false);
		return run(
			{
				pace: AGAIN_AT_ONCE,
				does: {
					text: ({ of }, run) =>
						run
							.progress(1, 2)
							.pipe(
								Effect.andThen(of === 'mine' ? Latch.await(broken) : Effect.never),
								Effect.andThen(Effect.fail('broken'))
							)
				}
			},
			({ ada, as, settled }) =>
				Effect.gen(function* () {
					const bo = yield* as('bo');
					const mine = Effect.map(ada.PilasterRunAnswer({ id: 'mine' }), ({ stands }) => stands);
					yield* ada.StockText({ id: 'mine', of: 'mine' });
					yield* settled(mine, (stands) => stands._tag === 'Working' && stands.total === 2);
					yield* bo.StockText({ id: 'other', of: 'other' });
					yield* settled(mine, (stands) => stands._tag === 'Working' && stands.beside === 1);
					yield* Latch.open(broken);
					const behind = { _tag: 'Waiting', before: 1 };
					yield* settled(mine, ({ _tag }) => _tag === 'Waiting', '10 seconds');
					expect(yield* mine).toEqual(behind);
					expect((yield* ada.PilasterPulse({ desk: null })).runs).toMatchObject([
						{ id: 'mine', stands: behind }
					]);
				})
		);
	});

	test('a step that is done answers at once in the next attempt, and a step that failed runs again', () => {
		const asked: string[] = [];
		return run(
			{
				pace: AGAIN_AT_ONCE,
				does: {
					text: Effect.fnUntraced(function* (_, run) {
						const first = yield* run.step(
							'first',
							Schema.Struct({ at: Schema.Date }),
							Effect.sync(() => {
								asked.push('first');
								return { at: new Date(asked.length) };
							})
						);
						yield* run.step(
							'second',
							Schema.Void,
							Effect.suspend(() => {
								asked.push('second');
								return asked.length < 4 ? Effect.fail('not yet') : Effect.void;
							})
						);
						return `${first.at.getTime()}`;
					})
				}
			},
			({ ada, ended }) =>
				Effect.gen(function* () {
					yield* ada.StockText({ id: 'steps', of: 'all' });
					expect(yield* ended('steps')).toMatchObject({ how: 'done' });
					expect(asked).toEqual(['first', 'second', 'second', 'second']);
					expect(yield* ada.PilasterResult({ id: 'steps' })).toEqual({ _tag: 'Text', text: '1' });
				})
		);
	});

	test.each([
		{
			name: 'dies each time',
			text: () => Effect.die(new Error('The report itself is broken')),
			said: 'The report itself is broken'
		},
		{
			name: 'gives two steps one name',
			text: (_: unknown, run: Running) =>
				Effect.as(
					Effect.andThen(
						run.step('sum', Schema.Void, Effect.void),
						run.step('sum', Schema.Void, Effect.void)
					),
					''
				),
			said: 'two steps named sum'
		},
		{
			name: 'gives a text of more than 10 kB',
			text: () => Effect.succeed('ä'.repeat(5001)),
			said: 'a text of 10002 bytes'
		}
	])('a work that $name has failed, and the log has the reason', ({ text, said }) =>
		run({ pace: AGAIN_AT_ONCE, does: { text } }, ({ ada, ended, heard }) =>
			Effect.gen(function* () {
				yield* ada.StockText({ id: 'broken', of: 'all' });
				expect(yield* ended('broken')).toEqual({ how: 'failed', reason: { _tag: 'Died' } });
				expect(heard.join('\n')).toContain(said);
			})
		)
	);

	test('a clerk whose work dies over its rows leaves these rows in the log, without a value that is hidden from them', () =>
		run(
			{
				pace: AGAIN_AT_ONCE,
				does: {
					text: (_, run) =>
						Effect.flatMap(Stream.runCollect(run.rows(Products)), (rows) =>
							Effect.die(new Error(rows.map(lineOf).join('')))
						)
				}
			},
			({ as, ended, heard, stock }) =>
				Effect.gen(function* () {
					yield* stock([...SHELF.slice(0, 3), { id: 'kept-back', secret: true }]);
					const cy = yield* as('cy');
					yield* cy.StockText({ id: 'broken', of: 'all' });
					expect(yield* ended('broken', cy)).toMatchObject({ how: 'failed' });
					const log = heard.join('\n');
					expect(log).toContain('p-1002,Product p-1002,2,closed');
					expect(COSTS.filter((cost) => log.includes(String(cost)))).toEqual([]);
					expect(log).not.toContain('kept-back');
				})
		));

	test('a storage that is away leaves the work open and counts no attempt, and Stop ends it', () =>
		run({ pace: { ...AGAIN_AT_ONCE, away: 0.05 } }, ({ ada, ended, heard, settled, storage }) =>
			Effect.gen(function* () {
				storage.state.fails = 'away';
				yield* ada.StockFile({ id: 'patient', of: 'all' });
				yield* ada.StockFile({ id: 'ended', of: 'all' });
				yield* settled(
					Effect.sync(() => heard.filter((line) => line.includes('patient waits')).length),
					(waits) => waits > 6
				);
				yield* ada.PilasterCancelRun({ id: 'ended' });
				expect(yield* ended('ended')).toEqual({ how: 'canceled', reason: null });
				storage.state.fails = null;
				expect(yield* ended('patient')).toEqual({ how: 'done', reason: null });
				expect(storage.files.size).toBe(1);
			})
		));

	test('a storage that refuses the file ends the work with its answer', () =>
		run({}, ({ ada, ended, storage }) =>
			Effect.gen(function* () {
				storage.state.fails = 'refused';
				yield* ada.StockFile({ id: 'refused', of: 'all' });
				expect(yield* ended('refused')).toEqual({
					how: 'failed',
					reason: { _tag: 'StorageRefused', said: '403 AccessDenied' }
				});
			})
		));

	test('a deleted product leaves the text, the file and the steps of each work that read it, and a work over suppliers keeps its own', () =>
		run(
			{
				does: {
					text: Effect.fnUntraced(function* ({ of }, run) {
						if (of === 'suppliers') {
							const all = yield* Stream.runCollect(run.rows(Suppliers));
							return yield* run.step(
								'named',
								Schema.String,
								Effect.succeed(all.map(({ name }) => name).join())
							);
						}
						return (yield* counted(run)).costs;
					})
				}
			},
			({ ada, ended, isErased, remove, rows, stock, storage }) =>
				Effect.gen(function* () {
					yield* stock(SHELF.slice(0, 3));
					yield* ada.CreateSupplier({ id: 'acme', name: 'Acme' });
					yield* ada.StockText({ id: 'text', of: 'products' });
					yield* ada.StockFile({ id: 'file', of: 'products' });
					yield* ada.StockText({ id: 'other', of: 'suppliers' });
					for (const id of ['text', 'file', 'other'])
						expect(yield* ended(id)).toMatchObject({ how: 'done' });
					expect(storage.texts().join('')).toContain('900001');
					expect(yield* rows.answer('text', 'counted')).toContain('900001');
					const other = yield* ada.PilasterResult({ id: 'other' });
					const told = Effect.map(ada.PilasterPulse({ desk: null }), ({ runs }) =>
						Object.fromEntries(runs.map(({ id, result }) => [id, result]))
					);
					expect(yield* told).toEqual({
						text: { _tag: 'Text' },
						file: {
							_tag: 'File',
							name: 'stock.csv',
							size: storage.texts().join('').length
						},
						other: { _tag: 'Text' }
					});
					yield* remove('p-1001');
					yield* isErased('p-1001');
					expect(yield* told).toEqual({
						text: { _tag: 'Erased' },
						file: { _tag: 'Erased' },
						other: { _tag: 'Text' }
					});
					expect(storage.files.size).toBe(0);
					expect(yield* rows.answer('text', 'counted')).toBeNull();
					expect(yield* ada.PilasterResult({ id: 'text' })).toEqual({ _tag: 'Erased' });
					expect(yield* ada.PilasterResult({ id: 'file' })).toEqual({ _tag: 'Erased' });
					expect(yield* ada.PilasterResult({ id: 'other' })).toEqual(other);
					expect(yield* rows.answer('other', 'named')).not.toBeNull();
				})
		));

	test('a storage that refuses keeps a deletion open until it takes the file, and the result of a later work stays', () => {
		let isHeld = true;
		return run(
			{
				does: {
					text: Effect.fnUntraced(function* (_, run) {
						const { costs } = yield* counted(run);
						while (isHeld) yield* Effect.andThen(run.progress(1, 2), Effect.sleep('20 millis'));
						return costs;
					})
				}
			},
			({ ada, deletionOf, ended, isErased, remove, rows, settled, stock, storage, time }) =>
				Effect.gen(function* () {
					yield* stock(SHELF.slice(0, 2));
					yield* ada.StockFile({ id: 'file', of: 'all' });
					yield* ended('file');
					yield* ada.StockText({ id: 'text', of: 'all' });
					yield* settled(rows.answer('text', 'counted'), (answer) => answer !== null);
					storage.state.fails = 'refused';
					yield* remove('p-1001');
					yield* settled(
						Effect.sync(() => storage.state.removals.length),
						(asked) => asked > 0
					);
					isHeld = false;
					expect(yield* ended('text')).toMatchObject({ how: 'done' });
					expect(yield* ada.PilasterResult({ id: 'text' })).toEqual({
						_tag: 'Text',
						text: ' 900000'
					});
					expect(yield* deletionOf('p-1001')).toBe('running');
					expect(storage.files.size).toBe(1);
					expect(yield* ada.PilasterResult({ id: 'file' })).toEqual({ _tag: 'Erased' });
					const asked = storage.state.removals.length;
					yield* time.jump('3 hours');
					yield* settled(
						Effect.sync(() => storage.state.removals.length),
						(removals) => removals > asked
					);
					expect(yield* ada.PilasterResult({ id: 'text' })).toEqual({
						_tag: 'Text',
						text: ' 900000'
					});
					storage.state.fails = null;
					yield* time.jump('3 hours');
					yield* isErased('p-1001');
					expect(storage.files.size).toBe(0);
				})
		);
	});

	test('a work that is at work when a product is deleted begins again, and nothing of it holds the product', () => {
		let attempts = 0;
		return run(
			{
				does: {
					file: Effect.fnUntraced(function* (_, run) {
						attempts += 1;
						const { costs } = yield* counted(run);
						if (attempts === 1) yield* Effect.never;
						return csvOf(Stream.encodeText(Stream.make(costs)));
					})
				}
			},
			({ ada, ended, isErased, remove, rows, settled, stock, storage }) =>
				Effect.gen(function* () {
					yield* stock(SHELF.slice(0, 3));
					yield* ada.StockFile({ id: 'open', of: 'all' });
					yield* settled(rows.answer('open', 'counted'), (answer) => answer !== null);
					yield* remove('p-1001');
					yield* isErased('p-1001');
					expect(yield* ended('open')).toMatchObject({ how: 'done' });
					expect(attempts).toBe(2);
					expect(storage.texts()).toEqual([' 900000 900002']);
					expect(yield* rows.answer('open', 'counted')).not.toContain('900001');
				})
		);
	});

	test('an upload that lands after a deletion for good goes with the 7 days of its work', () => {
		let attempts = 0;
		return run(
			{
				does: {
					file: (_, run) => {
						attempts += 1;
						const rows = run.rows(Products).pipe(Stream.map(lineOf), Stream.encodeText);
						const waits = Stream.fromEffect(attempts === 1 ? Effect.never : Effect.void);
						return Effect.succeed(csvOf(Stream.concat(rows, Stream.drain(waits))));
					}
				}
			},
			({ ada, ended, isErased, remove, settled, stock, storage, time }) =>
				Effect.gen(function* () {
					yield* stock(SHELF.slice(0, 2));
					yield* ada.StockFile({ id: 'report', of: 'all' });
					yield* settled(
						Effect.sync(() => storage.state.uploads.length),
						(uploads) => uploads === 1
					);
					yield* remove('p-1001');
					yield* isErased('p-1001');
					expect(yield* ended('report')).toMatchObject({ how: 'done' });
					const [late = ''] = storage.state.uploads;
					storage.files.set(late, { type: 'text/csv', text: 'p-1001' });
					yield* settled(
						Effect.gen(function* () {
							yield* time.jump('7 days');
							yield* Effect.sleep('200 millis');
							return storage.texts().join();
						}),
						(texts) => !texts.includes('p-1000')
					);
					expect(storage.texts()).toEqual([]);
				})
		);
	});

	test('a deletion for good after an outage of the storage: the work begins again while ten old files go at once', () =>
		run(
			{ pace: { ...AGAIN_AT_ONCE, away: 0.05 } },
			({ ada, deletionOf, ended, isErased, remove, settled, stock, storage }) =>
				Effect.gen(function* () {
					const gone = Latch.makeUnsafe(false);
					const going = new Set<string>();
					let isWriting = false;
					yield* stock(SHELF.slice(0, 2));
					storage.state.fails = 'away';
					yield* ada.StockFile({ id: 'report', of: 'all' });
					yield* settled(
						Effect.sync(() => storage.state.uploads.length),
						(uploads) => uploads > 12
					);
					storage.state.uploading = () =>
						Effect.andThen(
							Effect.sync(() => void (isWriting = true)),
							Effect.never
						);
					storage.state.fails = null;
					yield* settled(
						Effect.sync(() => isWriting),
						Boolean
					);
					storage.state.uploading = () => Effect.void;
					storage.state.removing = (key) =>
						Effect.suspend(() => {
							going.add(key);
							return Latch.await(gone);
						});
					yield* remove('p-1001');
					expect(yield* ended('report', ada, '20 seconds')).toMatchObject({ how: 'done' });
					yield* settled(
						Effect.sync(() => going.size),
						(removals) => removals >= 10,
						'20 seconds'
					);
					yield* Effect.sleep('200 millis');
					expect(going.size).toBe(10);
					expect(yield* deletionOf('p-1001')).toBe('running');
					yield* Latch.open(gone);
					yield* isErased('p-1001');
					expect(going.size).toBeGreaterThan(12);
					expect(storage.texts()).toEqual(['p-1000,Product p-1000,0,900000\n']);
				})
		));

	test('two products are deleted while a report writes, and one removal of the storage takes long: the next deletion finds the new file', () => {
		const slow = Latch.makeUnsafe(false);
		const both = Latch.makeUnsafe(false);
		let isLate = false;
		let attempts = 0;
		return run(
			{
				does: {
					file: (_, run) => {
						attempts += 1;
						const rows = run.rows(Products).pipe(Stream.map(lineOf), Stream.encodeText);
						const waits = Stream.fromEffect(attempts === 1 ? Effect.never : Effect.void);
						return Effect.succeed(csvOf(Stream.concat(rows, Stream.drain(waits))));
					}
				}
			},
			({ ada, ended, isErased, remove, settled, stock, storage }) =>
				Effect.gen(function* () {
					yield* stock(SHELF.slice(0, 4));
					yield* ada.StockFile({ id: 'report', of: 'all' });
					yield* settled(
						Effect.sync(() => storage.state.uploads.length),
						(uploads) => uploads === 1
					);
					storage.state.removing = () => {
						if (storage.state.removals.length === 1) return Latch.await(both);
						return storage.state.removals.length === 2
							? Latch.open(both).pipe(
									Effect.andThen(Latch.await(slow)),
									Effect.map(() => void (isLate = true))
								)
							: Effect.void;
					};
					yield* Effect.all([remove('p-1000'), remove('p-1001')], { concurrency: 2 });
					expect(yield* ended('report')).toMatchObject({ how: 'done' });
					yield* Latch.open(slow);
					yield* settled(
						Effect.sync(() => isLate),
						Boolean
					);
					for (const id of ['p-1000', 'p-1001']) yield* isErased(id);
					expect(storage.texts()).toEqual([
						'p-1002,Product p-1002,2,900002\np-1003,Product p-1003,3,900003\n'
					]);
					expect(yield* ada.PilasterResult({ id: 'report' })).toMatchObject({
						address: expect.stringContaining([...storage.files.keys()].join())
					});
					yield* remove('p-1002');
					yield* isErased('p-1002');
					expect(storage.files.size).toBe(0);
					expect(yield* ada.PilasterResult({ id: 'report' })).toEqual({ _tag: 'Erased' });
				})
		);
	});

	test('a server that lost its turn stops its upload, and the file of the next server stays', () =>
		run({ pace: AGAIN_AT_ONCE }, ({ ada, ended, rows, settled, stock, storage }) =>
			Effect.gen(function* () {
				yield* stock(SHELF.slice(0, 2));
				let isCut = false;
				storage.state.uploading = () =>
					Effect.onInterrupt(Effect.never, () => Effect.sync(() => (isCut = true)));
				yield* ada.StockFile({ id: 'report', of: 'all' });
				yield* settled(
					Effect.sync(() => storage.state.uploads.length),
					(uploads) => uploads === 1
				);
				yield* rows.leave('report', 1);
				const { taken } = yield* settled(rows.turn('report'), ({ taken }) => taken === 2);
				yield* rows.writes('report', taken, 'works/next');
				storage.files.set('works/next', { type: 'text/csv', text: 'next' });
				const made = { name: 'stock.csv', type: 'text/csv', size: 4, file: 'works/next' };
				expect(yield* rows.finish('report', taken, made)).toBe(true);
				yield* settled(
					Effect.sync(() => isCut),
					Boolean,
					'5 seconds'
				);
				expect(yield* ended('report')).toEqual({ how: 'done', reason: null });
				expect(yield* ada.PilasterResult({ id: 'report' })).toMatchObject({
					address: 'https://files.test/works/next?name=stock.csv&saves'
				});
				expect(storage.texts()).toEqual(['next']);
			})
		));

	test('an agent starts a work, asks how far it is and gets its result', () =>
		run({}, ({ stock, tool, settled }) =>
			Effect.gen(function* () {
				yield* stock(SHELF.slice(0, 2));
				yield* tool('cy', 'StockText', { id: 'by-agent', of: 'all' });
				const answer = yield* settled(
					Effect.orDie(tool('cy', 'PilasterRunAnswer', { id: 'by-agent' }) as never),
					(found) => JSON.stringify(found).includes('Ended')
				);
				expect(JSON.stringify(answer)).toContain('"how":"done"');
				const result = JSON.stringify(yield* tool('cy', 'PilasterResult', { id: 'by-agent' }));
				expect(result).toContain('p-1000,Product p-1000,0,closed');
				expect(result).not.toContain('900000');
			})
		));
});

test('a work that takes a file is refused', () => {
	const input = { list: Schema.NullOr(Attachment({ most: '1 MB' })) };
	expect(() => Records.Work('Odd', { right: MayReport, input })).toThrow('takes a file in list');
});

const inTime = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

test('a work that dies each time has failed within a minute and a half', () =>
	inTime(
		Effect.gen(function* () {
			const { clock } = yield* makeTimeAt(10);
			const { ada, ended } = yield* openReports({
				clock,
				does: { text: () => Effect.fail('broken') }
			});
			const from = clock.currentTimeMillisUnsafe();
			yield* ada.StockText({ id: 'broken', of: 'all' });
			expect(yield* ended('broken')).toEqual({ how: 'failed', reason: { _tag: 'Died' } });
			const took = clock.currentTimeMillisUnsafe() - from;
			expect(took).toBeGreaterThan(36_000);
			expect(took).toBeLessThan(90_000);
		})
	));

const inRounds = () => {
	let rounds = 0;
	return {
		forever: (each: Effect.Effect<void>) =>
			each.pipe(
				Effect.andThen(Effect.promise(() => new Promise((done) => setTimeout(done, 20)))),
				Effect.andThen(Effect.sync(() => void (rounds += 1))),
				Effect.forever
			),
		another: Effect.suspend(() => {
			const before = rounds;
			return eventually(
				Effect.sync(() => rounds),
				(now) => now > before + 1
			);
		})
	};
};

test('a work that says nothing for ten minutes has failed, and one that says something goes on', () => {
	let says = true;
	const { forever, another } = inRounds();
	return inTime(
		Effect.gen(function* () {
			const { ada, ended, settled, time } = yield* openReports({
				does: {
					text: (_, run) => forever(Effect.suspend(() => (says ? run.progress(1, 2) : Effect.void)))
				}
			});
			yield* ada.StockText({ id: 'silent', of: 'all' });
			const stands = Effect.map(ada.PilasterRunAnswer({ id: 'silent' }), ({ stands }) => stands);
			yield* settled(stands, ({ _tag }) => _tag === 'Working');
			for (let nine = 0; nine < 3; nine += 1) {
				yield* time.jump('9 minutes');
				yield* another;
				yield* Effect.sleep('300 millis');
				expect(yield* stands).toMatchObject({ _tag: 'Working' });
			}
			says = false;
			yield* another;
			yield* time.jump('9 minutes');
			yield* Effect.sleep('300 millis');
			expect(yield* stands).toMatchObject({ _tag: 'Working' });
			yield* time.jump('1 minute');
			expect(yield* ended('silent')).toEqual({ how: 'failed', reason: { _tag: 'StoodStill' } });
		})
	);
});

test('a work that never ends is stopped after an hour, and the next work goes on', () => {
	let attempts = 0;
	const { forever, another } = inRounds();
	return inTime(
		Effect.gen(function* () {
			const { ada, as, ended, settled, time } = yield* openReports({
				does: {
					text: ({ of }, run) => {
						if (of === 'short') return Effect.succeed('short');
						attempts += 1;
						return forever(run.progress(1, 2));
					}
				}
			});
			yield* ada.StockText({ id: 'endless', of: 'all' });
			const stands = Effect.map(ada.PilasterRunAnswer({ id: 'endless' }), ({ stands }) => stands);
			yield* settled(stands, ({ _tag }) => _tag === 'Working');
			for (let nine = 0; nine < 6; nine += 1) {
				yield* time.jump('9 minutes');
				yield* another;
				yield* Effect.sleep('300 millis');
				expect(yield* stands).toMatchObject({ _tag: 'Working' });
			}
			yield* time.jump('6 minutes');
			expect(yield* ended('endless')).toEqual({ how: 'stopped', reason: { _tag: 'TookTooLong' } });
			const bo = yield* as('bo');
			yield* bo.StockText({ id: 'short', of: 'short' });
			expect(yield* ended('short', bo)).toMatchObject({ how: 'done' });
			expect(attempts).toBe(1);
		})
	);
});

test('a work that waits for the directory of people goes on when it answers again', () =>
	inTime(
		Effect.gen(function* () {
			const waits = { until: () => {} };
			const asked = new Promise<void>((done) => (waits.until = done));
			const begun = Latch.makeUnsafe(false);
			const { ada, directory, ended, stock } = yield* openReports({
				does: {
					text: Effect.fnUntraced(function* (_, run) {
						yield* Latch.open(begun);
						yield* Effect.promise(() => asked);
						return (yield* counted(run)).costs;
					})
				}
			});
			yield* stock(SHELF.slice(0, 2));
			yield* ada.StockText({ id: 'waits', of: 'all' });
			yield* Latch.await(begun);
			directory.isAway = true;
			waits.until();
			yield* Effect.sleep('1500 millis');
			expect((yield* ada.PilasterRunAnswer({ id: 'waits' })).stands._tag).toBe('Working');
			directory.isAway = false;
			expect(yield* ended('waits')).toMatchObject({ how: 'done' });
			expect(yield* ada.PilasterResult({ id: 'waits' })).toEqual({
				_tag: 'Text',
				text: ' 900000 900001'
			});
		})
	));

test('a server adds what a work needs to the tables of an older version, and removes the steps that it left', () =>
	inTime(
		Effect.gen(function* () {
			const { client, store } = yield* postgres.emptyDatabase;
			const { SqlClient } = yield* Effect.promise(() => import('effect/sql/SqlClient'));
			yield* Effect.scoped(
				Effect.gen(function* () {
					const { ada, ended, stock } = yield* openReports({ store });
					yield* stock(SHELF.slice(0, 1));
					yield* ada.ArchiveProductOnMany({ id: 'old', chosen: { ids: ['p-1000'] } });
					yield* ended('old');
				})
			);
			yield* Effect.provide(
				Effect.gen(function* () {
					const sql = yield* SqlClient;
					yield* sql`ALTER TABLE ${sql(`${PRODUCT_NAME}_runs`)} DROP COLUMN lane, DROP COLUMN taken,
						DROP COLUMN progress, DROP COLUMN goal, DROP COLUMN result, DROP COLUMN file, DROP COLUMN spent,
						DROP COLUMN erased, DROP COLUMN forgotten`;
					yield* sql`ALTER TABLE ${sql(`${PRODUCT_NAME}_deletions`)} DROP COLUMN emptied`;
					yield* sql`INSERT INTO ${sql(`${PRODUCT_NAME}_run_steps`)} (run, step, answer)
						VALUES ('text', 'left', '"900000"')`;
				}),
				client
			);
			const { ada, ended, isErased, remove, rows, stock } = yield* openReports({
				store,
				does: { text: () => Effect.succeed('all') }
			});
			const { runs } = yield* ada.PilasterPulse({ desk: null });
			expect(runs).toMatchObject([{ id: 'old', done: 1, stands: { how: 'done' } }]);
			yield* ada.StockText({ id: 'text', of: 'all' });
			expect(yield* ended('text')).toMatchObject({ how: 'done' });
			expect(yield* ada.PilasterResult({ id: 'text' })).toEqual({ _tag: 'Text', text: 'all' });
			expect(yield* rows.answer('text', 'left')).toBeNull();
			yield* stock(SHELF.slice(1, 2));
			yield* remove('p-1001');
			yield* isErased('p-1001');
		})
	));
