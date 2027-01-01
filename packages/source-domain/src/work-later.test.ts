import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Layer from 'effect/Layer';
import * as Schema from 'effect/Schema';
import * as Scope from 'effect/Scope';
import * as Stream from 'effect/Stream';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { PRODUCT_NAME } from '#repo/core/internal';
import { PilasterResultClosed } from './index.ts';
import { RecordStore } from './store.ts';
import { held, openPlaces } from './testing/erasing.ts';
import { durableProcessWith, oneProcessWith } from './testing/one-process.ts';
import { startPostgres, tablesIn } from './testing/postgres.ts';
import {
	csvOf,
	lineOf,
	makeStorage,
	openReports,
	Products,
	Suppliers,
	type Does,
	type Release,
	type Running
} from './testing/reports.ts';
import { makeTime } from './testing/time.ts';

const scope = Scope.makeUnsafe();
let postgres: Effect.Success<typeof startPostgres>;
beforeAll(async () => {
	postgres = await Effect.runPromise(Effect.provideService(startPostgres, Scope.Scope, scope));
}, 120_000);
afterAll(() => Effect.runPromise(Scope.close(scope, Exit.void)));

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

const LONG = 90_000;
const TYPED = 'Hartwell';
const OLD_COST = 900_001;
const SHELF = [0, 1, 2].map((index) => ({ id: `p-${index}`, cost: 900_000 + index }));

const heldBack = <R>(
	{ write, read }: Readonly<Record<'write' | 'read', Effect.Effect<void>>>,
	store: Layer.Layer<RecordStore, never, R>
) =>
	Layer.effect(
		RecordStore,
		Effect.map(RecordStore, (rows) =>
			RecordStore.of({
				...rows,
				table: (shape) =>
					Effect.map(rows.table(shape), (opened) => ({
						...opened,
						write: (...given) => Effect.andThen(write, opened.write(...given)),
						page: (...given) => Effect.tap(opened.page(...given), () => read)
					}))
			})
		)
	).pipe(Layer.provide(store));

const counted = (run: Running, more = '') =>
	run.step(
		'counted',
		Schema.String,
		Stream.runFold(
			run.rows(Products),
			() => more,
			(text, row) => text + lineOf(row)
		)
	);

const openWeeks = Effect.gen(function* () {
	const { database, sql, placesOf, resting } = yield* openPlaces(postgres);
	const time = yield* makeTime;
	const storage = makeStorage();
	const serve = Effect.fnUntraced(function* (
		does: Partial<Does>,
		release: Release = 'whole',
		files: Pick<typeof storage, 'layer'> = storage
	) {
		const server = yield* Scope.make();
		yield* Effect.addFinalizer(() => Scope.close(server, Exit.void));
		const reports = yield* openReports({
			clock: time.clock,
			storage: files,
			store: tablesIn(database),
			host: durableProcessWith({ isOff: () => false }).pipe(Layer.provide(database), Layer.orDie),
			does,
			release
		}).pipe(Scope.provide(server));
		return { ...reports, stop: Scope.close(server, Exit.void) };
	});
	const countIn = (table: string) =>
		Effect.map(sql`SELECT 1 FROM ${sql(`${PRODUCT_NAME}_${table}`)}`, (found) => found.length);
	return { serve, time, storage, placesOf, countIn, resting };
});

const withinADay = Effect.fnUntraced(function* (
	{ jump }: Effect.Success<typeof makeTime>,
	isThere: Effect.Effect<boolean, unknown>
) {
	for (let hour = 0; !(yield* isThere); hour += 1) {
		expect(hour, 'hours until the storage was asked').toBeLessThan(24);
		yield* jump('1 hour');
		yield* Effect.sleep('1 second');
	}
});

const givesTyped: Partial<Does> = {
	text: ({ of }, run) =>
		Effect.gen(function* () {
			const text = yield* counted(run, of);
			if (of.endsWith('for long'))
				return yield* Effect.forever(Effect.andThen(run.progress(1, 2), Effect.sleep('50 millis')));
			return text;
		}),
	file: ({ of }, run) =>
		Effect.map(counted(run, of), (text) => csvOf(Stream.encodeText(Stream.make(text))))
};

type Weeks = Effect.Success<typeof openWeeks>;
const fourRuns = Effect.fnUntraced(function* (
	{ ada, ended, rows, settled, stock }: Effect.Success<ReturnType<Weeks['serve']>>,
	{ resting }: Pick<Weeks, 'resting'>
) {
	yield* stock(SHELF);
	yield* ada.StockFile({ id: 'file', of: TYPED });
	expect(yield* ended('file')).toMatchObject({ how: 'done' });
	yield* ada.StockText({ id: 'text', of: TYPED });
	expect(yield* ended('text')).toMatchObject({ how: 'done' });
	yield* ada.StockText({ id: 'canceled', of: `${TYPED} for long` });
	yield* settled(rows.answer('canceled', 'counted'), (answer) => answer !== null);
	yield* ada.PilasterCancelRun({ id: 'canceled' });
	expect(yield* ended('canceled')).toMatchObject({ how: 'canceled' });
	yield* ada.ArchiveProductOnMany({
		id: 'many',
		chosen: { search: '', filters: { name: [{ contains: 'p-2' }, { contains: TYPED }] } }
	});
	expect(yield* ended('many')).toMatchObject({ how: 'done' });
	yield* settled(resting, (runs) => runs === 4);
});

test(
	'7 days later nothing is left of the runs while the storage refuses, and the file goes within a day of the storage taking it, also after a restart',
	() =>
		run(
			Effect.gen(function* () {
				const weeks = yield* openWeeks;
				const { serve, time, storage, placesOf, countIn } = weeks;
				const first = yield* serve(givesTyped);
				yield* fourRuns(first, weeks);
				const [key] = storage.files.keys();
				expect(yield* placesOf(TYPED)).not.toEqual([]);
				expect(yield* countIn('run_steps')).toBe(3);
				expect(yield* countIn('run_lines')).toBe(1);
				storage.state.fails = 'refused';
				yield* time.jump('7 days');
				yield* first.settled(placesOf(TYPED), (places) => places.length === 0);
				yield* first.settled(
					Effect.all([countIn('runs'), countIn('run_steps'), countIn('run_lines')]),
					(counts) => counts.join() === '1,0,0'
				);
				expect(yield* Effect.flip(first.ada.PilasterResult({ id: 'file' }))).toMatchObject({
					_tag: 'PilasterRunMissing'
				});
				for (const asked of [2, 3]) {
					yield* withinADay(
						time,
						Effect.sync(() => storage.state.removals.length >= asked)
					);
				}
				expect(new Set(storage.state.removals)).toEqual(new Set([key]));
				yield* Effect.sleep('1 second');
				yield* first.stop;
				yield* time.jump('70 seconds');
				yield* serve(givesTyped);
				yield* Effect.sleep('1 second');
				expect(storage.files.size).toBe(1);
				storage.state.fails = null;
				yield* withinADay(
					time,
					Effect.map(countIn('runs'), (count) => count === 0)
				);
				expect(storage.files.size).toBe(0);
			})
		),
	LONG
);

test(
	'an upload that lands after its work was stopped goes with the 7 days',
	() =>
		run(
			Effect.gen(function* () {
				const { serve, time, storage, countIn, resting } = yield* openWeeks;
				const { ada, ended, settled, stock } = yield* serve({});
				yield* stock(SHELF);
				storage.state.uploading = () => Effect.never;
				yield* ada.StockFile({ id: 'late', of: 'all' });
				yield* settled(
					Effect.sync(() => storage.state.uploads.length),
					Boolean
				);
				yield* ada.PilasterCancelRun({ id: 'late' });
				expect(yield* ended('late')).toEqual({ how: 'canceled', reason: null });
				yield* settled(resting, (runs) => runs === 1);
				const [key = ''] = storage.state.uploads;
				storage.files.set(key, { type: 'text/csv', text: String(OLD_COST) });
				yield* time.jump('7 days');
				yield* settled(countIn('runs'), (count) => count === 0);
				expect(storage.files.size).toBe(0);
			})
		),
	LONG
);

test(
	'7 days later nothing is left of the works of a release that has none any more',
	() =>
		run(
			Effect.gen(function* () {
				const weeks = yield* openWeeks;
				const { serve, time, storage, placesOf, countIn } = weeks;
				const first = yield* serve(givesTyped);
				yield* fourRuns(first, weeks);
				yield* first.stop;
				yield* time.jump('70 seconds');
				const second = yield* serve({}, 'withoutWorks');
				yield* Effect.sleep('1 second');
				expect(storage.files.size).toBe(1);
				yield* time.jump('7 days');
				yield* second.settled(countIn('runs'), (count) => count === 0);
				yield* second.settled(placesOf(TYPED), (places) => places.length === 0);
				expect(storage.files.size).toBe(0);
				expect(yield* countIn('run_steps')).toBe(0);
			})
		),
	LONG
);

test(
	'a release without a resource closes each result that was read from it, and leaves the others open',
	() =>
		run(
			Effect.gen(function* () {
				const { serve, time } = yield* openWeeks;
				const first = yield* serve({
					text: ({ of }, run) =>
						of === 'suppliers' ? Effect.as(Stream.runDrain(run.rows(Suppliers)), of) : counted(run)
				});
				yield* first.stock(SHELF);
				for (const of of ['suppliers', 'products']) {
					yield* first.ada.StockText({ id: of, of });
					expect(yield* first.ended(of)).toMatchObject({ how: 'done' });
				}
				yield* first.stop;
				yield* time.jump('70 seconds');
				const { ada } = yield* serve({}, 'withoutSuppliers');
				expect(yield* Effect.flip(ada.PilasterResult({ id: 'suppliers' }))).toEqual(
					new PilasterResultClosed({ right: null })
				);
				expect(yield* ada.PilasterResult({ id: 'products' })).toMatchObject({ _tag: 'Text' });
				const { runs } = yield* ada.PilasterPulse({ desk: null });
				expect(Object.fromEntries(runs.map(({ id, result }) => [id, result]))).toEqual({
					suppliers: { _tag: 'Closed' },
					products: { _tag: 'Text' }
				});
			})
		),
	LONG
);

test(
	'a release without a resource stops a work that has read it, and names the list, not a right',
	() =>
		run(
			Effect.gen(function* () {
				const { serve, time } = yield* openWeeks;
				const first = yield* serve({
					text: (_, run) =>
						Effect.andThen(
							Stream.runDrain(run.rows(Suppliers)),
							Effect.forever(Effect.andThen(run.progress(1, 2), Effect.sleep('50 millis')))
						)
				});
				yield* first.ada.StockText({ id: 'under-way', of: 'all' });
				yield* first.settled(first.rows.readBy('under-way'), (read) => read.includes('Suppliers'));
				yield* first.stop;
				yield* time.jump('70 seconds');
				const second = yield* serve({ text: (_, run) => counted(run) }, 'withoutSuppliers');
				expect(yield* second.ended('under-way')).toEqual({
					how: 'stopped',
					reason: { _tag: 'ListGone' }
				});
			})
		),
	LONG
);

test(
	'a release without a storage ends a deletion once the 7 days of the file are over, and names the file that stays',
	() =>
		run(
			Effect.gen(function* () {
				const { serve, time, storage, resting } = yield* openWeeks;
				const first = yield* serve({});
				yield* first.stock(SHELF);
				yield* first.ada.StockFile({ id: 'left', of: 'all' });
				yield* first.settled(resting, (runs) => runs === 1);
				yield* first.stop;
				yield* time.jump('70 seconds');
				const nowhere = { layer: Layer.empty as unknown as typeof storage.layer };
				const { deletionOf, heard, isErased, remove, settled } = yield* serve(
					{},
					'withoutWorks',
					nowhere
				);
				yield* remove('p-1');
				yield* settled(
					Effect.sync(() => heard.join()),
					(said) => said.includes('still holds values')
				);
				expect(yield* deletionOf('p-1')).toBe('running');
				yield* time.jump('7 days');
				yield* settled(
					Effect.sync(() => heard.join()),
					(said) => said.includes('Files of a run stay')
				);
				yield* time.jump('1 hour');
				yield* isErased('p-1');
				yield* remove('p-2');
				yield* isErased('p-2');
				const [key = 'none'] = storage.files.keys();
				expect(heard.filter((said) => said.includes('may hold')).join()).toContain(key);
			})
		),
	LONG
);

test(
	'a table takes a deletion late, and no work that read its old row meanwhile keeps the product',
	() =>
		run(
			Effect.gen(function* () {
				const { database, placesOf } = yield* openPlaces(postgres);
				const storage = makeStorage();
				const table = yield* held;
				const reading = yield* held;
				const work = yield* held;
				let isHeld = false;
				let isRead: boolean | undefined;
				const { ada, ended, isErased, remove, rows, settled, stock } = yield* openReports({
					storage,
					store: heldBack(
						{
							write: Effect.suspend(() => (isHeld ? table.wait : Effect.void)),
							read: Effect.suspend(() => {
								if (isRead === undefined) return Effect.void;
								isRead = true;
								return reading.wait;
							})
						},
						tablesIn(database)
					),
					host: oneProcessWith({}).pipe(Layer.provide(database), Layer.orDie),
					does: {
						text: (_, run) => counted(run),
						file: ({ of }, run) =>
							Effect.gen(function* () {
								const text = yield* counted(run);
								if (of === 'slow') yield* work.wait;
								return csvOf(Stream.encodeText(Stream.make(text)));
							})
					}
				});
				const placesOfOld = Effect.map(placesOf(String(OLD_COST)), (places) => [
					...places,
					...storage.texts().filter((text) => text.includes(String(OLD_COST)))
				]);
				yield* stock(SHELF);
				yield* ada.StockText({ id: 'text', of: 'all' });
				yield* ada.StockFile({ id: 'file', of: 'all' });
				for (const id of ['text', 'file']) expect(yield* ended(id)).toMatchObject({ how: 'done' });
				isRead = false;
				yield* ada.StockFile({ id: 'open', of: 'slow' });
				yield* settled(
					Effect.sync(() => isRead),
					(is) => is === true
				);
				isHeld = true;
				yield* remove('p-1');
				yield* Effect.sleep('2 seconds');
				yield* reading.open;
				yield* settled(rows.answer('open', 'counted'), (answer) => answer !== null);
				expect(yield* ada.PilasterResult({ id: 'text' })).toMatchObject({
					text: expect.stringContaining(String(OLD_COST))
				});
				expect(storage.texts().join()).toContain(String(OLD_COST));
				yield* table.open;
				yield* isErased('p-1');
				expect(yield* placesOfOld).toEqual([]);
				for (const id of ['text', 'file'])
					expect(yield* ada.PilasterResult({ id })).toEqual({ _tag: 'Erased' });
				yield* work.open;
				expect(yield* ended('open')).toMatchObject({ how: 'done' });
				expect(yield* placesOfOld).toEqual([]);
				expect(storage.texts()).toEqual(['p-0,Product p-0,1,900000\np-2,Product p-2,1,900002\n']);
			})
		),
	LONG
);
