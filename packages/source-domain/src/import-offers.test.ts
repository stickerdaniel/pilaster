import * as Clock from 'effect/Clock';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Layer from 'effect/Layer';
import * as Schedule from 'effect/Schedule';
import * as Scope from 'effect/Scope';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { RecordStore } from './store.ts';
import { rowOf } from './testing/files.ts';
import { openLodge, type LodgeClient } from './testing/lodge.ts';
import { startPostgres } from './testing/postgres.ts';

const scope = Scope.makeUnsafe();
let postgres: Effect.Success<typeof startPostgres>;
beforeAll(async () => {
	postgres = await Effect.runPromise(Effect.provideService(startPostgres, Scope.Scope, scope));
}, 120_000);
afterAll(() => Effect.runPromise(Scope.close(scope, Exit.void)));
const STORES = {
	memory: Effect.succeed(RecordStore.layerMemory),
	Postgres: Effect.suspend(() => Effect.map(postgres.emptyDatabase, ({ store }) => store))
};

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

type Store = typeof RecordStore.Service;
type Table = Effect.Success<ReturnType<Store['table']>>;

const watched = (
	store: Layer.Layer<RecordStore>,
	{ table = (_, opened) => opened, opened = () => {} }: Seam
) => {
	const open =
		(runs: Store['runs']): Store['runs']['open'] =>
		(run, most) =>
			Effect.tap(runs.open(run, most), ({ length }) => Effect.sync(() => opened(length)));
	return Layer.effect(
		RecordStore,
		Effect.map(RecordStore, (held) =>
			RecordStore.of({
				...held,
				table: (shape) =>
					Effect.map(held.table(shape), (rows) => table(shape.name, rows as Table) as never),
				runs: new Proxy(held.runs, {
					get: (rows, method) => (method === 'open' ? open(rows) : Reflect.get(rows, method))
				})
			})
		)
	).pipe(Layer.provide(store));
};
interface Seam {
	readonly table?: (name: string, opened: Table) => Table;
	readonly opened?: (lines: number) => void;
}

const line = (at: number, roomId: string | null, others: object = {}) => {
	const values = { guest: `Guest ${at}`, nights: 1, secret: false, roomId, nextId: null };
	return rowOf(at, { ...values, ...others });
};
const roomed = Effect.fnUntraced(function* (
	client: LodgeClient,
	rooms: readonly string[] = ['attic', 'blue']
) {
	const made = yield* Effect.forEach(rooms, (id) => client.CreateRoom({ id, floor: 1 }));
	const atLeast = made.flatMap(({ commits }) => commits);
	yield* client.RoomCount({ search: '', filters: {} }, { atLeast });
});
const ended = Effect.fnUntraced(function* (
	client: LodgeClient,
	rows: ReadonlyArray<ReturnType<typeof line>>
) {
	const file = { file: 'stays.csv', columns: [], rows: rows.length, parts: 1 };
	yield* client.StayImport({ id: 'import-may', ...file, existing: 'leaveOut' });
	yield* client.PilasterImportRows({ id: 'import-may', part: 0, rows });
	return yield* client.PilasterRunAnswer({ id: 'import-may' }).pipe(
		Effect.repeat({
			until: ({ stands }) => stands._tag === 'Ended',
			schedule: Schedule.spaced('20 millis')
		}),
		Effect.timeout('60 seconds')
	);
});
const brought = Effect.fnUntraced(function* (
	client: LodgeClient,
	rows: ReadonlyArray<ReturnType<typeof line>>,
	before = 0
) {
	const { done, leftOut } = yield* ended(client, rows);
	const { entries } = yield* client
		.StayPage({
			search: '',
			filters: {},
			sort: { by: 'id', descending: false },
			take: 100,
			after: null
		})
		.pipe(
			Effect.repeat({
				until: ({ entries }) => entries.length === before + done,
				schedule: Schedule.spaced('20 millis')
			}),
			Effect.timeout('10 seconds')
		);
	return {
		saved: entries.map(({ record: { guest, roomId, nextId, spareId } }) => [
			guest,
			roomId ?? nextId ?? spareId
		]),
		leftOut: leftOut.map(({ outcome, text, count }) => ({ outcome, text, count }))
	};
});
const refused = (count: number, field = 'Room') => ({
	outcome: 'refused',
	text: expect.stringContaining(field),
	count
});

test.each(['memory', 'Postgres'] as const)(
	'in %s an import with three rows for one free room saves the first and refuses two',
	(kind) =>
		run(
			Effect.gen(function* () {
				const { ada } = yield* openLodge(yield* STORES[kind]);
				yield* roomed(ada);
				const rows = [line(1, 'attic'), line(2, 'attic'), line(3, 'blue'), line(4, 'attic')];
				expect(yield* brought(ada, rows)).toEqual({
					saved: [
						['Guest 1', 'attic'],
						['Guest 3', 'blue']
					],
					leftOut: [refused(2)]
				});
			})
		)
);

test('a row waits for the room of an earlier row, also when it takes the room in another field', () =>
	run(
		Effect.gen(function* () {
			const { ada } = yield* openLodge();
			yield* roomed(ada);
			const rows = [line(1, 'attic'), line(2, null, { spareId: 'attic' }), line(3, 'blue')];
			expect(yield* brought(ada, rows)).toEqual({
				saved: [
					['Guest 1', 'attic'],
					['Guest 3', 'blue']
				],
				leftOut: [refused(1, 'Spare')]
			});
		})
	));

test('an import leaves out the stay whose room is taken, and an undo and a copy of it are refused', () =>
	run(
		Effect.gen(function* () {
			const { ada } = yield* openLodge();
			yield* roomed(ada, ['attic', 'blue', 'cellar']);
			const { values: first } = line(1, 'attic');
			yield* ada.CreateStay({ id: 'one', ...first } as never);
			const moved = { id: 'one', revision: 1, changes: { roomId: 'blue' } };
			const { commits: atLeast } = yield* ada.UpdateStay(moved);
			yield* ada.StayCount({ search: '', filters: {} }, { atLeast });
			const rows = [line(2, 'attic'), line(3, 'blue')];
			expect(yield* brought(ada, rows, 1)).toEqual({
				saved: [
					['Guest 2', 'attic'],
					['Guest 1', 'blue']
				],
				leftOut: [refused(1)]
			});
			const back = { id: 'one', revision: 2, changes: { roomId: 'attic' } };
			const { values: copied } = line(4, 'blue');
			const taken = (id: string) => ({
				_tag: 'ReferenceRefused',
				chosen: [{ field: 'roomId', id }]
			});
			expect(yield* Effect.flip(ada.UpdateStay(back))).toMatchObject(taken('attic'));
			expect(yield* Effect.flip(ada.CreateStay({ id: 'four', ...copied } as never))).toMatchObject(
				taken('blue')
			);
		})
	));

test('an import whose list is late still gives a free room to one row alone', () =>
	run(
		Effect.gen(function* () {
			let since = 0;
			const late = watched(yield* STORES.Postgres, {
				table: (name, opened) =>
					name !== 'Stays'
						? opened
						: {
								...opened,
								write: (writes) =>
									Effect.flatMap(Clock.currentTimeMillis, (now) => {
										since ||= now;
										return Effect.delay(opened.write(writes), Math.max(0, since + 2000 - now));
									})
							}
			});
			const { ada } = yield* openLodge(late, { listed: 200 });
			yield* roomed(ada);
			const rows = [line(1, 'attic'), line(2, 'attic'), line(3, 'attic')];
			expect(yield* brought(ada, rows)).toEqual({
				saved: [['Guest 1', 'attic']],
				leftOut: [refused(2)]
			});
		})
	));

test('a row that waits for the list is decided when its list never takes the earlier row', () =>
	run(
		Effect.gen(function* () {
			const stuck = watched(RecordStore.layerMemory, {
				table: (name, opened) =>
					name === 'Stays'
						? { ...opened, write: () => Effect.die(new Error('The disk is full')) }
						: opened
			});
			const { ada } = yield* openLodge(stuck, { listed: 100, claimed: 1000 });
			yield* roomed(ada);
			const rows = [line(1, 'attic'), line(2, 'attic'), line(3, 'blue')];
			expect(yield* ended(ada, rows)).toMatchObject({ done: 3, leftOut: [] });
		})
	));

test('an import with a condition over another table sends its rows side by side', () =>
	run(
		Effect.gen(function* () {
			const turns: number[] = [];
			const store = watched(RecordStore.layerMemory, {
				opened: (count) => void turns.push(count)
			});
			const { ada } = yield* openLodge(store);
			yield* roomed(ada);
			const rows = [1, 2, 3, 4].map((at) => line(at, null, { nextId: 'attic' }));
			expect(yield* brought(ada, rows)).toEqual({
				saved: rows.map(({ values }) => [values['guest'], 'attic']),
				leftOut: []
			});
			expect(turns.filter((open) => open > 0)).toEqual([4]);
		})
	));

test(
	'an import goes on when a row for a free room died',
	() =>
		run(
			Effect.gen(function* () {
				let died = 0;
				const failing = watched(RecordStore.layerMemory, {
					table: (name, opened) =>
						name !== 'Rooms'
							? opened
							: {
									...opened,
									all: (asked) =>
										asked.asked?.length && died++ === 0
											? Effect.die(new Error('The connection is lost'))
											: opened.all(asked)
								}
				});
				const { ada } = yield* openLodge(failing);
				yield* roomed(ada);
				const rows = Array.from({ length: 41 }, (_, at) => line(at + 1, 'attic'));
				expect(yield* brought(ada, rows)).toEqual({
					saved: [['Guest 2', 'attic']],
					leftOut: [refused(40)]
				});
			})
		),
	90_000
);
