import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Fiber from 'effect/Fiber';
import * as Latch from 'effect/Latch';
import * as Layer from 'effect/Layer';
import * as Scope from 'effect/Scope';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { PRODUCT_NAME } from '#repo/core/internal';
import type { NoticeRows } from './notice-rows.ts';
import type { Notice } from './notices.ts';
import { layerPostgres } from './postgres.ts';
import { RecordStore } from './store.ts';
import { openPlaces } from './testing/erasing.ts';
import { durableProcessWith } from './testing/one-process.ts';
import { startPostgres } from './testing/postgres.ts';
import { MayReport, openReports, Records, type OpenReports } from './testing/reports.ts';
import { makeTime } from './testing/time.ts';

const scope = Scope.makeUnsafe();
let postgres: Effect.Success<typeof startPostgres>;
beforeAll(async () => {
	postgres = await Effect.runPromise(Effect.provideService(startPostgres, Scope.Scope, scope));
}, 120_000);
afterAll(() => Effect.runPromise(Scope.close(scope, Exit.void)));

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

const NAMED = 'Zanzibar waits for a refund';
const some = <A>(count: number, make: (index: number) => A) =>
	Array.from({ length: count }, (_, index) => make(index));
const sending = ({ here }: Pick<OpenReports, 'here'>, notice: Omit<Notice, 'to'>) =>
	here(Effect.flatMap(Records.Notices, (notices) => notices.send({ ...notice, to: MayReport })));
const about = (id: string) => ({ resourceName: 'Products', id });

type Writing = (write: Effect.Effect<void>) => Effect.Effect<void>;
const held = Effect.fnUntraced(function* (writing: Writing = (write) => write) {
	const { database, sql, placesOf } = yield* openPlaces(postgres);
	const waiting = ({ add, newest, dropFor, dropBefore, forget }: NoticeRows): NoticeRows => ({
		add: (notice) => writing(add(notice)),
		newest,
		dropFor,
		dropBefore,
		forget
	});
	const store = Layer.effect(
		RecordStore,
		Effect.map(RecordStore, (rows) => RecordStore.of({ ...rows, notices: waiting(rows.notices) }))
	).pipe(Layer.provide(layerPostgres(database)));
	const texts = Effect.map(
		sql<{ readonly text: string }>`SELECT text FROM ${sql(`${PRODUCT_NAME}_notices`)} ORDER BY id`,
		(found) => found.map(({ text }) => text)
	);
	return { store, database, texts, placesOf };
});

test('a record that is deleted for good takes its notices along, and leaves the others', () =>
	run(
		Effect.gen(function* () {
			const { store, texts, placesOf } = yield* held();
			const reports = yield* openReports({ store });
			yield* reports.stock([{ id: 'mug' }, { id: 'cap' }]);
			yield* sending(reports, { id: 'a', text: NAMED, opens: about('mug') });
			yield* sending(reports, { id: 'b', text: `${NAMED} again`, opens: about('mug') });
			yield* sending(reports, { id: 'c', text: 'cap', opens: about('cap') });
			yield* sending(reports, {
				id: 'd',
				text: 'lens',
				opens: { resourceName: 'Products', lens: 'Low' }
			});
			yield* reports.remove('mug');
			yield* reports.isErased('mug');
			expect(yield* texts).toEqual(['cap', 'lens']);
			expect(yield* placesOf(NAMED)).toEqual([]);
		})
	));

test('a notice sent after the deletion leaves no row, with an old id and with a new one', () =>
	run(
		Effect.gen(function* () {
			const { store, texts } = yield* held();
			const reports = yield* openReports({ store });
			yield* reports.stock([{ id: 'mug' }, { id: 'cap' }]);
			yield* sending(reports, { id: 'old', text: NAMED, opens: about('mug') });
			yield* reports.remove('mug');
			yield* reports.isErased('mug');
			yield* sending(reports, { id: 'old', text: NAMED, opens: about('mug') });
			yield* sending(reports, { id: 'new', text: NAMED, opens: about('mug') });
			expect(yield* texts).toEqual([]);
			yield* sending(reports, { id: 'old', text: 'cap', opens: about('cap') });
			yield* sending(reports, { id: 'old', text: NAMED, opens: about('mug') });
			expect(yield* texts).toEqual(['cap']);
		})
	));

test('a notice that is still being written when its record is gone leaves no row', () =>
	run(
		Effect.gen(function* () {
			const [begins, mayWrite] = [Latch.makeUnsafe(false), Latch.makeUnsafe(false)];
			const { store, texts } = yield* held((write) =>
				Latch.open(begins).pipe(Effect.andThen(Latch.await(mayWrite)), Effect.andThen(write))
			);
			const reports = yield* openReports({ store });
			yield* reports.stock([{ id: 'mug' }]);
			const sender = yield* Effect.forkChild(
				sending(reports, { id: 'late', text: NAMED, opens: about('mug') })
			);
			yield* Latch.await(begins);
			yield* reports.remove('mug');
			yield* reports.isErased('mug');
			yield* Latch.open(mayWrite);
			yield* Fiber.join(sender);
			expect(yield* texts).toEqual([]);
		})
	));

test(
	'600 notices that meet the deletion of their record leave none behind',
	() =>
		run(
			Effect.gen(function* () {
				const { store, texts } = yield* held((write) =>
					write.pipe(Effect.delay('300 millis'), Effect.andThen(Effect.sleep('25 millis')))
				);
				const reports = yield* openReports({ store });
				const ids = some(600, (index) => `p-${index}`);
				yield* reports.stock(ids.map((id) => ({ id })));
				yield* Effect.forEach(ids, (id) => reports.ada.ArchiveProduct({ id }), { concurrency: 50 });
				yield* Effect.forEach(
					ids.entries(),
					([index, id]) =>
						Effect.all(
							[
								sending(reports, { id, text: id, opens: about(id) }).pipe(
									Effect.delay(index % 2 === 0 ? 0 : (index % 40) * 2)
								),
								reports.ada
									.DeleteProduct({ id })
									.pipe(Effect.delay(index % 2 === 0 ? (index % 40) * 2 : 0))
							],
							{ concurrency: 'unbounded' }
						),
					{ concurrency: 60 }
				);
				yield* Effect.forEach(ids, (id) => reports.isErased(id), { concurrency: 50 });
				expect(yield* texts).toEqual([]);
			})
		),
	120_000
);

test('a server that ended between the notice and its look leaves nothing after the next start', () =>
	run(
		Effect.gen(function* () {
			const { store, texts } = yield* held();
			const reports = yield* openReports({ store });
			yield* reports.stock([{ id: 'mug' }]);
			yield* reports.remove('mug');
			yield* reports.isErased('mug');
			const { notices } = yield* reports.here(RecordStore);
			yield* notices.add({
				id: 'late',
				at: reports.time.now(),
				to: { right: MayReport.key },
				text: NAMED,
				opens: about('mug'),
				about: { aggregate: 'Product', record: 'mug' }
			});
			expect(yield* texts).toEqual([NAMED]);
			const next = yield* openReports({ store: Layer.fresh(store) });
			yield* next.ada.PilasterPulse({ desk: null });
			expect(yield* texts).toEqual([]);
		})
	));

describe('the last notice of a project', () => {
	test('is gone 92 days later in memory', () =>
		run(
			Effect.gen(function* () {
				const reports = yield* openReports();
				const { notices } = yield* reports.here(RecordStore);
				const all = notices.newest({
					person: 'ada',
					rights: [MayReport.key],
					but: { person: { after: '', without: [] }, right: { after: '', without: [] } },
					take: 9
				});
				yield* sending(reports, { id: 'due', text: NAMED });
				yield* reports.time.jump('90 days');
				yield* Effect.sleep('1 second');
				expect(yield* all).toHaveLength(1);
				expect((yield* reports.ada.PilasterPulse({ desk: null, notices: true })).notices).toEqual({
					unread: 0,
					list: []
				});
				yield* reports.time.jump('2 days');
				yield* reports.settled(all, (found) => found.length === 0, '20 seconds');
			})
		));

	test.each([
		['the same server', false],
		['a server that started again in between', true]
	])(
		'is gone 92 days later on Postgres, on %s',
		(_, startsAgain) =>
			run(
				Effect.gen(function* () {
					const { database, texts } = yield* held();
					const time = yield* makeTime;
					const serve = Effect.gen(function* () {
						const server = yield* Scope.make();
						yield* Effect.addFinalizer(() => Scope.close(server, Exit.void));
						const reports = yield* openReports({
							clock: time.clock,
							store: layerPostgres(database),
							host: durableProcessWith({ isOff: () => false }).pipe(
								Layer.provide(database),
								Layer.orDie
							)
						}).pipe(Scope.provide(server));
						return { ...reports, stop: Scope.close(server, Exit.void) };
					});
					const first = yield* serve;
					yield* sending(first, { id: 'due', text: NAMED });
					yield* time.jump('45 days');
					yield* Effect.sleep('1 second');
					if (startsAgain) {
						yield* first.stop;
						yield* time.jump('70 seconds');
						yield* serve;
					}
					expect(yield* texts).toEqual([NAMED]);
					yield* time.jump('47 days');
					yield* first.settled(texts, (found) => found.length === 0, '30 seconds');
				})
			),
		60_000
	);
});
