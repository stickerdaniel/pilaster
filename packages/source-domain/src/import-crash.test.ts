import { availableParallelism } from 'node:os';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Layer from 'effect/Layer';
import * as Scope from 'effect/Scope';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { layerPostgres } from './postgres.ts';
import { endingBefore, type Ending } from './testing/ending.ts';
import { openPlaces } from './testing/erasing.ts';
import { openFiles, rowOf } from './testing/files.ts';
import { durableProcessWith } from './testing/one-process.ts';
import { startPostgres } from './testing/postgres.ts';
import { makeTime } from './testing/time.ts';

const [PART, PARTS] = (process.env['CRASHES'] ?? '').replace('all', '1/1').split('/').map(Number);
const A_FEW = 8;
const LEASE_OVER = '70 seconds';
const AT_ONCE = Math.min(5, availableParallelism());
const WRITES = [
	'enter',
	'reads',
	'rest',
	'take',
	'seal',
	'sending',
	'settle',
	'leave',
	'end',
	'write'
];

const scope = Scope.makeUnsafe();
let postgres: Effect.Success<typeof startPostgres>;
beforeAll(async () => {
	postgres = await Effect.runPromise(Effect.provideService(startPostgres, Scope.Scope, scope));
}, 120_000);
afterAll(() => Effect.runPromise(Scope.close(scope, Exit.void)));

const id = 'import-spring';
const mug = (line: number) => ({ name: `Mug ${line}`, sku: `M-${line}`, price: line });
const lines = (from: number, count: number) =>
	Array.from({ length: count }, (_, index) => from + index);
const created = lines(1, 10).map((line) => rowOf(line, mug(line)));
const changed = lines(11, 10).map((line) =>
	rowOf(line, { price: 1000 + line }, { id: `old-${line}`, revision: 1, met: [`old-${line}`] })
);

const leftOut = [rowOf(21, mug(1)), rowOf(22, mug(11))];

const crashedBefore = Effect.fnUntraced(function* (write: number) {
	const { database, quiet } = yield* openPlaces(postgres);
	const serve = Effect.fnUntraced(function* (ending?: Ending) {
		const { clock, jump } = yield* makeTime;
		if (!ending) yield* jump(LEASE_OVER);
		const server = yield* Scope.make();
		yield* Effect.addFinalizer(() => Scope.close(server, Exit.void));
		const plain = layerPostgres(database);
		const files = yield* openFiles({
			clock,
			store: ending ? Layer.provide(ending.layerStore, plain) : plain,
			host: durableProcessWith(ending?.seams ?? { isOff: () => false }).pipe(
				Layer.provide(database),
				Layer.orDie
			)
		}).pipe(Scope.provide(server));
		return { ...files, stop: Scope.close(server, Exit.void) };
	});
	const send = ({ ada }: Pick<Effect.Success<ReturnType<typeof serve>>, 'ada'>) =>
		Effect.gen(function* () {
			const file = { file: 'mugs.csv', columns: [], rows: 22, existing: 'change' } as const;
			yield* ada.ProductImport({ id, parts: 2, ...file }, { commandId: `start/${id}` });
			for (const [part, rows] of [created, [...changed, ...leftOut]].entries())
				yield* ada.PilasterImportRows({ id, part, rows }, { commandId: `rows/${id}/${part}` });
		});
	const ending = endingBefore(write, WRITES);
	const first = yield* serve(ending);
	for (const line of lines(11, 10))
		yield* first.ada.CreateProduct({ id: `old-${line}`, ...mug(line) });
	yield* first.settled(Effect.orDie(first.listed()), (records) => records.length === 10);
	yield* Effect.sleep('1 second');
	yield* ending.begin;
	yield* Effect.raceFirst(
		ending.ended,
		Effect.andThen(send(first), Effect.andThen(first.ended(id), Effect.sleep('1 second')))
	).pipe(Effect.timeout('60 seconds'));
	yield* ending.rest;
	if (ending.isOff()) yield* Effect.sleep('500 millis');
	yield* Effect.forkDetach(first.stop);
	yield* Effect.sleep('500 millis');
	const second = yield* serve();
	yield* send(second);
	const answer = yield* second
		.ended(id)
		.pipe(
			Effect.tapError(() =>
				Effect.sync(() => console.log(`stuck after ${write} ${ending.names.at(-1)}`))
			)
		);
	yield* quiet('120 seconds');
	const prices = new Map((yield* second.listed()).map(({ id, price }) => [id, price]));
	const records = yield* Effect.forEach([...created, ...changed], ({ id }) =>
		Effect.map(second.ada.ProductDetails({ id }), (found) => ({
			listed: prices.get(id),
			price: found?.record.price,
			events: found?.history.length
		}))
	);
	return {
		names: ending.names,
		name: ending.names.at(-1) ?? 'no end',
		told: {
			how: answer.stands,
			done: answer.done,
			leftOut: answer.leftOut.map(({ text }) => text)
		},
		records
	};
}, Effect.scoped);

test(
	'a server ends in the middle of an import, and the next one does each row once and tells it as done',
	() =>
		Effect.gen(function* () {
			const right = {
				told: {
					how: { _tag: 'Ended', how: 'done', reason: null },
					done: 20,
					leftOut: ['The SKU stands in an earlier line too.', 'This product is there already.']
				},
				records: [
					...lines(1, 10).map((price) => ({ listed: price, price, events: 1 })),
					...lines(1011, 10).map((price) => ({ listed: price, price, events: 2 }))
				]
			};
			const { names, name, ...whole } = yield* crashedBefore(Number.POSITIVE_INFINITY);
			expect(whole, name).toEqual(right);
			const writes = names.length;
			const chosen = PARTS
				? lines(1, writes).filter((write) => write % PARTS === Number(PART) % PARTS)
				: lines(0, A_FEW).map((index) => Math.ceil(((index + 0.5) * writes) / A_FEW));
			const ends = yield* Effect.forEach(
				chosen,
				(write) =>
					crashedBefore(write).pipe(
						Effect.map(({ name, told, records }) => ({ name, told, records })),
						Effect.tap(({ name }) =>
							Effect.sync(() => console.log(`${write} of ${writes}, ${name}`))
						)
					),
				{ concurrency: AT_ONCE }
			);
			expect(ends).toEqual(ends.map(({ name }) => ({ name, ...right })));
		}).pipe(Effect.scoped, Effect.runPromise),
	PARTS ? 3_000_000 : 240_000
);
