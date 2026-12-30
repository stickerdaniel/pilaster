import { availableParallelism } from 'node:os';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Layer from 'effect/Layer';
import * as Schema from 'effect/Schema';
import * as Scope from 'effect/Scope';
import * as Stream from 'effect/Stream';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { PRODUCT_NAME } from '#repo/core/internal';
import { FileWriter } from './files/index.ts';
import { layerPostgres } from './postgres.ts';
import { endingBefore, type Ending } from './testing/ending.ts';
import { openPlaces } from './testing/erasing.ts';
import { durableProcessWith } from './testing/one-process.ts';
import { startPostgres } from './testing/postgres.ts';
import { csvOf, lineOf, makeStorage, openReports, Products } from './testing/reports.ts';
import { makeTime } from './testing/time.ts';

const [PART, PARTS] = (process.env['CRASHES'] ?? '').replace('all', '1/1').split('/').map(Number);
const A_FEW = 8;
const LEASE_OVER = '70 seconds';
const AT_ONCE = Math.min(5, availableParallelism());
const WRITES = [
	'enter',
	'reads',
	'begin',
	'remember',
	'writes',
	'finish',
	'leave',
	'end',
	'forget',
	'fileGone'
];

const scope = Scope.makeUnsafe();
let postgres: Effect.Success<typeof startPostgres>;
beforeAll(async () => {
	postgres = await Effect.runPromise(Effect.provideService(startPostgres, Scope.Scope, scope));
}, 120_000);
afterAll(() => Effect.runPromise(Scope.close(scope, Exit.void)));

const id = 'stock';
const SHELF = Array.from({ length: 5 }, (_, index) => ({ id: `p-${index}`, cost: 100 + index }));

const storageFor = (
	{ layer }: Pick<ReturnType<typeof makeStorage>, 'layer'>,
	isOff: () => boolean
) => ({
	layer: Layer.effect(
		FileWriter,
		Effect.map(FileWriter, ({ write, open, remove }) => {
			const alive = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
				Effect.suspend(() => (isOff() ? Effect.never : effect));
			return FileWriter.of({
				write: (file) =>
					alive(write({ ...file, content: Stream.tap(file.content, () => alive(Effect.void)) })),
				open,
				remove: (key) => alive(remove(key))
			});
		})
	).pipe(Layer.provide(layer))
});

const crashedBefore = Effect.fnUntraced(function* (write: number) {
	const { database, sql, resting } = yield* openPlaces(postgres);
	const storage = makeStorage();
	const counted: string[] = [];
	const serve = Effect.fnUntraced(function* (ending?: Ending) {
		const { clock, jump } = yield* makeTime;
		if (!ending) yield* jump(LEASE_OVER);
		const server = yield* Scope.make();
		yield* Effect.addFinalizer(() => Scope.close(server, Exit.void));
		const plain = layerPostgres(database);
		const reports = yield* openReports({
			clock,
			pace: { waits: [0.05, 0.05, 0.05] },
			storage: storageFor(storage, ending?.isOff ?? (() => false)),
			store: ending ? Layer.provide(ending.layerStore, plain) : plain,
			host: durableProcessWith(ending?.seams ?? { isOff: () => false }).pipe(
				Layer.provide(database),
				Layer.orDie
			),
			does: {
				file: Effect.fnUntraced(function* (_, run) {
					const all = Stream.runCollect(Stream.map(run.rows(Products), lineOf));
					const lines = yield* run.step(
						'counted',
						Schema.Array(Schema.String),
						Effect.tap(all, () => Effect.sync(() => void counted.push(ending ? 'first' : 'second')))
					);
					yield* run.step('second', Schema.Void, Effect.void);
					return csvOf(Stream.encodeText(Stream.fromIterable(lines)));
				})
			}
		}).pipe(Scope.provide(server));
		return { ...reports, jump, stop: Scope.close(server, Exit.void) };
	});
	const send = ({ ada }: Pick<Effect.Success<ReturnType<typeof serve>>, 'ada'>) =>
		ada.StockFile({ id, of: 'all' }, { commandId: `start/${id}` });
	const left = Effect.all([
		sql`SELECT 1 FROM ${sql(`${PRODUCT_NAME}_runs`)}`,
		sql`SELECT 1 FROM ${sql(`${PRODUCT_NAME}_run_steps`)}`,
		Effect.sync(() => storage.texts())
	]).pipe(Effect.map((found) => found.flat().length));
	const restsOrIsGone = Effect.zipWith(resting, left, (runs, count) => runs === 1 || count === 0);
	const ending = endingBefore(write, WRITES);
	const first = yield* serve(ending);
	yield* first.stock(SHELF);
	yield* Effect.sleep('1 second');
	yield* ending.begin;
	yield* Effect.raceFirst(
		ending.ended,
		Effect.gen(function* () {
			yield* send(first);
			yield* first.ended(id);
			yield* first.settled(resting, (runs) => runs === 1);
			yield* first.jump('7 days');
			yield* first.settled(left, (count) => count === 0);
			yield* Effect.sleep('500 millis');
		})
	).pipe(Effect.timeout('90 seconds'));
	yield* ending.rest;
	yield* Effect.forkDetach(first.stop);
	yield* Effect.sleep('500 millis');
	const second = yield* serve();
	yield* send(second);
	const told = yield* Effect.gen(function* () {
		const end = yield* second.ended(id);
		yield* second.settled(restsOrIsGone, Boolean);
		const files = storage.texts();
		return { end, files, result: yield* second.ada.PilasterResult({ id }) };
	}).pipe(Effect.catchTag('PilasterRunMissing', () => Effect.succeed(null)));
	yield* second.jump('7 days');
	yield* second.settled(left, (count) => count === 0);
	return { names: ending.names, name: ending.names.at(-1) ?? 'no end', told, counted };
}, Effect.scoped);

test(
	'a server ends in the middle of a work, and the next one ends it with one file and forgets it',
	() =>
		Effect.gen(function* () {
			const text = SHELF.map(({ id, cost }) => `${id},Product ${id},1,${cost}\n`).join('');
			const { names, told } = yield* crashedBefore(Number.POSITIVE_INFINITY);
			expect(told).toBeNull();
			const writes = names.length;
			const whole = names.map((_, index) => index + 1);
			const chosen = PARTS
				? whole.filter((write) => write % PARTS === Number(PART) % PARTS)
				: whole.slice(0, A_FEW).map((_, index) => Math.ceil(((index + 0.5) * writes) / A_FEW));
			const remembered = names.findIndex((name) => name.endsWith('remember')) + 1;
			const ends = yield* Effect.forEach(
				chosen,
				(write) =>
					crashedBefore(write).pipe(
						Effect.tap(({ name, told, counted }) =>
							Effect.sync(() => {
								console.log(`${write} of ${writes}, ${name}, counted ${counted.join(' ')}`);
								if (told)
									expect(told, name).toMatchObject({
										end: { how: 'done', reason: null },
										result: { _tag: 'File', name: 'stock.csv', size: text.length },
										files: [text]
									});
								if (write > remembered) expect(counted, name).toEqual(['first']);
							})
						)
					),
				{ concurrency: AT_ONCE }
			);
			expect(ends.some(({ told }) => told !== null)).toBe(true);
		}).pipe(Effect.scoped, Effect.runPromise),
	PARTS ? 3_000_000 : 240_000
);
