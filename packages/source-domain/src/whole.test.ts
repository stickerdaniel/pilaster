import * as Domain from '@alchemy.run/domain';
import * as Clock from 'effect/Clock';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Latch from 'effect/Latch';
import * as Layer from 'effect/Layer';
import * as Logger from 'effect/Logger';
import * as Result from 'effect/Result';
import * as Schedule from 'effect/Schedule';
import * as Schema from 'effect/Schema';
import * as Scope from 'effect/Scope';
import { SqlClient } from 'effect/sql/SqlClient';
import { afterAll, beforeAll, expect, test } from 'vitest';
import * as Admin from '#repo/core/internal';
import { connect } from './connect.ts';
import { FileStore } from './files/index.ts';
import { ListFilling, RecordMissing, RecordStore, snapshotOf } from './index.ts';
import { listedFor } from './origin.ts';
import { DELETIONS_NAME } from './postgres-deletions.ts';
import { layerPostgres } from './postgres.ts';
import type { Journal } from './store.ts';
import { oneProcessWith } from './testing/one-process.ts';
import { rowsAt, startPostgres, tablesIn } from './testing/postgres.ts';
import { openAccounts, plain, plainVault } from './testing/accounts.ts';
import { makeTime } from './testing/time.ts';
import { makeBucket, PDF } from './testing/tools.ts';
import { carry, guardsLive, MaySeeShelves, Records, SignedIn } from './testing/workshop.ts';
import { whole } from './whole-live.ts';

const LONG = 90_000;
const GUEST_TABLE = /^Inn\.GuestTableProjection\//;

const scope = Scope.makeUnsafe();
let postgres: Effect.Success<typeof startPostgres>;
beforeAll(async () => {
	postgres = await Effect.runPromise(Effect.provideService(startPostgres, Scope.Scope, scope));
}, 120_000);
afterAll(() => Effect.runPromise(Scope.close(scope, Exit.void)));

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

const Named = Schema.Struct({ id: Schema.String, name: Schema.String });
const NEW_FIELDS = {
	none: {},
	needed: { level: Schema.Int },
	withFirstValue: { level: Schema.Int.pipe(Schema.withDecodingDefaultKey(Effect.succeed(1))) },
	file: {
		paper: Schema.NullOr(Admin.Attachment({ most: '1 MB' })).pipe(
			Schema.withDecodingDefaultKey(Effect.succeed(null))
		)
	},
	secret: {
		code: Schema.NullOr(Admin.Secret(Schema.String)).pipe(
			Schema.withDecodingDefaultKey(Effect.succeed(null))
		)
	}
};

interface Release {
	readonly version?: number;
	readonly adds?: keyof typeof NEW_FIELDS;
	readonly ordered?: boolean;
	readonly greets?: boolean;
	readonly model?: string;
	readonly lists?: string;
}

const innAt = ({
	version = 0,
	adds = 'none',
	ordered = true,
	greets = false,
	model = 'Inn',
	lists = ''
}: Release) => {
	const Guest = Schema.Struct({ ...Named.fields, ...NEW_FIELDS[adds] }) as unknown as typeof Named;
	class GuestGreeted extends Domain.Event('GuestGreeted', snapshotOf(Guest)) {}
	class GreetGuest extends Domain.Command('GreetGuest', {
		middleware: [SignedIn, MaySeeShelves],
		input: { id: Schema.String },
		events: [GuestGreeted],
		rejects: [RecordMissing]
	}) {}
	class GuestRecord extends Records.Aggregate('Guest', {
		schema: Guest,
		right: MaySeeShelves,
		deletes: MaySeeShelves,
		ordered: ordered as true,
		...((adds === 'secret' ? { reveals: MaySeeShelves } : {}) as object),
		...((greets
			? { commands: [GreetGuest], decide: { GreetGuest: () => ({ name: 'Greeted' }) } }
			: {}) as object)
	}) {}
	class RoomRecord extends Records.Aggregate('Room', { schema: Named, right: MaySeeShelves }) {}
	const Stay = Schema.Struct({
		guestId: Schema.String.pipe(Admin.refersTo(() => GuestRecord.schema)),
		roomId: Schema.String.pipe(Admin.refersTo(() => RoomRecord.schema)),
		wish: Schema.String
	});
	class StayRecord extends Records.Link('Stay', {
		schema: Stay,
		between: ['guestId', 'roomId'],
		right: MaySeeShelves
	}) {}
	const shown = { version, right: MaySeeShelves };
	class Guests extends Records.Resource(`${lists}Guests`, {
		...shown,
		from: GuestRecord,
		title: 'name',
		sorts: ['name'],
		exports: MaySeeShelves
	}) {}
	class Rooms extends Records.Resource(`${lists}Rooms`, {
		...shown,
		from: RoomRecord,
		title: 'name'
	}) {}
	class Stays extends Records.Resource(`${lists}Stays`, { ...shown, from: StayRecord }) {}
	const resources = Records.all(Guests, Rooms, Stays);
	class Inn extends Domain.Model(model, resources) {}
	class InnApi extends Domain.Api('InnApi', { model: Inn }) {}
	return {
		InnApi,
		Guests,
		GuestRecord,
		schemas: [GuestRecord.schema, StayRecord.schema],
		live: resources.guards.pipe(
			Layer.provideMerge(Inn.layer(resources.layer)),
			Layer.provideMerge(guardsLive)
		)
	};
};

const everyGuest = {
	search: '',
	filters: {},
	sort: { by: 'listPlace', descending: false },
	after: null
} as const;

const storeWith = (
	store: Layer.Layer<RecordStore>,
	change: (kept: RecordStore['Service']) => Partial<RecordStore['Service']>
) =>
	Layer.effect(
		RecordStore,
		Effect.map(RecordStore, (kept) => RecordStore.of({ ...kept, ...change(kept) }))
	).pipe(Layer.provide(store));

const journalWith =
	(change: (journal: Journal) => Partial<Journal>) =>
	({ journalOf }: RecordStore['Service']) => ({
		journalOf: (aggregate: Domain.Aggregate.Any) =>
			Effect.map(journalOf(aggregate), (journal) => journal && { ...journal, ...change(journal) })
	});

const eventually = <A, E>(read: Effect.Effect<A, E>, isDone: (found: A) => boolean) =>
	Effect.suspend(() => {
		let last: unknown;
		return Effect.result(read).pipe(
			Effect.tap((found) => Effect.sync(() => (last = found))),
			Effect.repeat({
				until: (found) => Result.isSuccess(found) && isDone(found.success),
				schedule: Schedule.spaced('50 millis')
			}),
			Effect.flatMap(Effect.fromResult),
			Effect.timeoutOrElse({
				duration: '40 seconds',
				orElse: () => Effect.die(new Error(`It stayed at ${JSON.stringify(last)}`))
			})
		);
	});

const openInn = Effect.gen(function* () {
	const { client } = yield* postgres.emptyDatabase;
	const context = yield* Layer.build(client);
	const database: typeof client = Layer.succeedContext(context);
	const sql = yield* Effect.provide(SqlClient, context);
	const serve = Effect.fnUntraced(function* ({
		stalled = /^$/,
		change = () => ({}),
		host = '',
		...release
	}: Release & {
		readonly host?: string;
		readonly stalled?: RegExp;
		readonly change?: Parameters<typeof storeWith>[1];
	} = {}) {
		const server = yield* Scope.make();
		yield* Effect.addFinalizer(() => Scope.close(server, Exit.void));
		const { InnApi, Guests, GuestRecord, live, schemas } = innAt(release);
		const told: string[] = [];
		const built = yield* Layer.build(
			live.pipe(
				Layer.provide(
					oneProcessWith({
						host,
						hold: (object, method) =>
							stalled.test(`${object} ${method}`) ? Effect.never : Effect.void
					}).pipe(Layer.provide(database), Layer.orDie)
				),
				Layer.provideMerge(storeWith(layerPostgres(database, { model: InnApi.model }), change)),
				Layer.provideMerge(Layer.succeed(FileStore, makeBucket().store)),
				Layer.provideMerge(plainVault),
				Layer.provideMerge(
					Logger.layer([Logger.make(({ message }) => void told.push(String(message)))])
				)
			)
		).pipe(Scope.provide(server));
		const ada = yield* InnApi.clientInProcess.pipe(
			Effect.provide(carry('ada')),
			Effect.provide(built)
		);
		const guests = Effect.map(ada.GuestPage({ ...everyGuest, take: 25 }), ({ entries }) =>
			entries.map(({ record }) => record)
		);
		const exported = Effect.map(
			ada.GuestExport({
				...everyGuest,
				...(release.ordered === false && { sort: { by: 'name', descending: false } }),
				fields: ['name']
			}),
			({ rows }) => rows.map(({ record }) => record.name)
		);
		const full = Effect.forEach(
			schemas,
			(schema) => whole(listedFor(schema) ?? expect.fail('no list shows this schema')),
			{ discard: true }
		).pipe(Effect.provide(built), Effect.timeout('40 seconds'));
		const erased = (id: string) =>
			Effect.map(
				sql`SELECT 1 FROM ${sql(DELETIONS_NAME)} WHERE id = ${id} AND due IS NULL`,
				(found) => found.length === 1
			);
		const openPage = Effect.gen(function* () {
			const house = connect(InnApi);
			const { list, run } = yield* Effect.provide(
				house.source(Guests),
				yield* Layer.build(
					house.layer.pipe(
						Layer.provide(InnApi.layerClientInProcess),
						Layer.provide([carry('ada'), Layer.succeedContext(built)])
					)
				)
			);
			const sort = { by: 'name', descending: false } as const;
			return {
				list: Effect.suspend(() => {
					let isBehind = false;
					return list({ search: '', filters: {}, sort, take: 25 }, null).pipe(
						Effect.provideService(Admin.Behind, () => void (isBehind = true)),
						Effect.map(({ entries }) => ({
							names: entries.map(({ record }) => record.name),
							isBehind
						}))
					);
				}),
				rename: (id: string, revision: number, name: string) =>
					run(
						{ command: GuestRecord.Update } as never,
						{ id, revision, changes: { name } } as never,
						{ commandId: `${id} ${revision}` }
					)
			};
		});
		return {
			ada,
			guests,
			openPage,
			exported,
			full,
			erased,
			told,
			stop: Scope.close(server, Exit.void)
		};
	});
	const rowsIn = (resource: string, version?: number) =>
		Effect.map(rowsAt(sql, resource, version), (rows) => rows.filter(({ row }) => row !== null));
	const queues = (key: string) =>
		Effect.map(
			sql<{ readonly object: string }>`
				SELECT DISTINCT object FROM alchemy_domain_objects
				WHERE object LIKE '%.Guest%Projection/%' AND starts_with(key, ${key}) ORDER BY object`,
			(found) => found.map(({ object }) => object)
		);
	const consumers = (key: string) =>
		Effect.map(queues(key), (found) => [...new Set(found.map((object) => object.split('/')[0]))]);
	return { serve, rowsIn, queues, consumers };
});

type Inn = Effect.Success<ReturnType<Effect.Success<typeof openInn>['serve']>>;

const seenIn = ({ ada }: Inn) =>
	Effect.map(
		ada.GuestPage({ ...everyGuest, filters: { archived: [true, false] }, take: 25 }),
		({ entries }) =>
			entries.map(({ record: { id, name, createdAt, archivedBy } }) => ({
				id,
				name,
				createdAt,
				archivedBy
			}))
	);

const fillTheInn = Effect.fnUntraced(function* ({ ada, guests }: Inn) {
	for (const id of ['ann', 'ben', 'cem', 'dan', 'eve', 'a/b ü:1%3A'])
		yield* ada.CreateGuest({ id, name: id });
	for (const id of ['attic', 'cellar']) yield* ada.CreateRoom({ id, name: id });
	yield* eventually(guests, (found) => found.length === 6);
	yield* ada.ReorderGuest({ id: 'ann', after: 'cem', before: 'dan' });
	yield* ada.UpdateGuest({ id: 'ben', revision: 1, changes: { name: 'Benno' } });
	yield* ada.ArchiveGuest({ id: 'cem' });
	yield* ada.RestoreGuest({ id: 'cem' });
	yield* ada.ArchiveGuest({ id: 'dan' });
	const { reply } = yield* ada.AddStay({
		guestId: ['ann', 'ben', 'eve'],
		roomId: ['attic'],
		wish: 'quiet'
	});
	const [annStay = '', benStay = ''] = reply.ids;
	yield* ada.UpdateStay({ id: annStay, revision: 1, changes: { wish: 'sun' } });
	yield* ada.RemoveStay({ id: benStay });
	yield* ada.ArchiveGuest({ id: 'eve' });
	yield* ada.DeleteGuest({ id: 'eve' });
});

const TABLES = ['Guests', 'Stays', 'StayPast'];

test(
	'the server writes the same rows as Domain with each save, for records, links and their history',
	() =>
		run(
			Effect.gen(function* () {
				const { serve, rowsIn } = yield* openInn;
				const first = yield* serve({ change: () => ({ journalOf: () => Effect.undefined }) });
				yield* fillTheInn(first);
				yield* eventually(rowsIn('StayPast'), (rows) =>
					rows.some(({ row }) => row?.includes('"ended"') === true)
				);
				yield* eventually(rowsIn('Guests'), (rows) => rows.length === 5);
				yield* first.stop;
				const written = yield* serve({ version: 1 });
				yield* written.full;
				for (const table of TABLES) {
					const rows = yield* rowsIn(table, 1);
					expect(rows.length).toBeGreaterThan(0);
					expect(rows).toEqual(yield* rowsIn(table));
				}
				expect(yield* seenIn(written)).toHaveLength(5);
			})
		),
	LONG
);

test(
	'no file leaves the server while it still looks, and the first one that does has each record',
	() =>
		run(
			Effect.gen(function* () {
				const { serve } = yield* openInn;
				const first = yield* serve();
				for (const id of ['ann', 'ben', 'cem']) yield* first.ada.CreateGuest({ id, name: id });
				yield* first.stop;
				let left = 1;
				const dying = yield* serve({
					version: 1,
					change: ({ table }) => ({
						table: (shape) =>
							Effect.map(table(shape), (opened) => ({
								...opened,
								write: (rows) =>
									Effect.suspend(() => ((left -= 1) < 0 ? Effect.never : opened.write(rows)))
							}))
					})
				});
				yield* eventually(dying.guests, (found) => found.length === 1);
				expect(yield* Effect.flip(dying.exported)).toBeInstanceOf(ListFilling);
				yield* dying.stop;
				const gate = Latch.makeUnsafe();
				const next = yield* serve({
					version: 1,
					change: journalWith(({ events }) => ({
						events: (ids) => Effect.andThen(gate.await, events(ids))
					}))
				});
				expect(yield* Effect.flip(next.exported)).toBeInstanceOf(ListFilling);
				yield* gate.open;
				expect(yield* eventually(next.exported, () => true)).toEqual(['ann', 'ben', 'cem']);
			})
		),
	LONG
);

test(
	'a file has each record saved before the question, also one that Domain has not delivered',
	() =>
		run(
			Effect.gen(function* () {
				const { serve } = yield* openInn;
				const { ada, exported, full } = yield* serve({ stalled: GUEST_TABLE });
				yield* ada.CreateGuest({ id: 'ann', name: 'ann' });
				yield* full;
				expect(yield* exported).toEqual(['ann']);
				yield* ada.CreateGuest({ id: 'ben', name: 'ben' });
				expect(yield* exported).toEqual(['ann', 'ben']);
				yield* ada.UpdateGuest({ id: 'ann', revision: 1, changes: { name: 'Anna' } });
				expect(yield* exported).toEqual(['Anna', 'ben']);
			})
		),
	LONG
);

test(
	'a list shows a record that Domain has not delivered after a few seconds',
	() =>
		run(
			Effect.gen(function* () {
				const { serve } = yield* openInn;
				const { ada, guests, full } = yield* serve({ stalled: GUEST_TABLE });
				yield* full;
				yield* ada.CreateGuest({ id: 'ann', name: 'ann' });
				const seen = yield* eventually(guests, (found) => found.length === 1).pipe(
					Effect.timeout('10 seconds')
				);
				expect(seen.map(({ name }) => name)).toEqual(['ann']);
			})
		),
	LONG
);

test.each([0, 1])(
	'no file leaves a server of version %i that cannot find the events',
	(version) =>
		run(
			Effect.gen(function* () {
				const { serve } = yield* openInn;
				const first = yield* serve();
				yield* first.ada.CreateGuest({ id: 'ann', name: 'ann' });
				yield* first.stop;
				const blind = yield* serve({
					version,
					change: () => ({ journalOf: () => Effect.undefined })
				});
				yield* blind.ada.CreateGuest({ id: 'ben', name: 'ben' });
				yield* eventually(blind.guests, (found) => found.some(({ id }) => id === 'ben'));
				yield* Effect.sleep('2 seconds');
				expect(yield* Effect.flip(blind.exported)).toBeInstanceOf(ListFilling);
			})
		),
	LONG
);

test(
	'two releases that take turns have each record in both tables, and one consumer serves both',
	() =>
		run(
			Effect.gen(function* () {
				const { serve, rowsIn, consumers } = yield* openInn;
				const wanted = new Map<string, string>();
				for (const [turn, version] of [0, 1, 0, 1].entries()) {
					const inn = yield* serve({ version });
					const made = yield* inn.ada.CreateGuest({ id: `guest ${turn}`, name: `${turn}` });
					const atLeast = [...made.commits];
					wanted.set(`guest ${turn}`, `${turn}`);
					for (const earlier of Array.from({ length: turn }, (_, at) => at)) {
						const name = `${earlier} at ${turn}`;
						const { commits } = yield* inn.ada.UpdateGuest({
							id: `guest ${earlier}`,
							revision: turn - earlier,
							changes: { name }
						});
						atLeast.push(...commits);
						wanted.set(`guest ${earlier}`, name);
					}
					expect((yield* eventually(inn.exported, () => true)).toSorted()).toEqual(
						[...wanted.values()].toSorted()
					);
					yield* inn.ada.GuestPage({ ...everyGuest, take: 25 }, { atLeast });
					yield* eventually(consumers('drain-lease'), (held) => held.length === 0);
					expect(yield* consumers('in:')).toEqual([]);
					yield* inn.stop;
				}
				expect(yield* consumers('meta')).toEqual(['Inn.GuestTableProjection']);
				const names = yield* Effect.forEach([0, 1], (version) =>
					Effect.map(rowsIn('Guests', version), (rows) => rows.map(({ id }) => id))
				);
				expect(names).toEqual([
					['guest 0', 'guest 1', 'guest 2'],
					['guest 0', 'guest 1', 'guest 2', 'guest 3']
				]);
			})
		),
	LONG
);

const goBackFrom = Effect.fnUntraced(function* (
	{ serve, queues }: Effect.Success<typeof openInn>,
	version: number,
	clock?: Clock.Clock
) {
	let isStuck = false;
	const newer = yield* serve({
		version,
		greets: true,
		change: ({ table }) => ({
			table: (shape) =>
				Effect.map(table(shape), (opened) => ({
					...opened,
					write: (rows) => Effect.suspend(() => (isStuck ? Effect.never : opened.write(rows)))
				}))
		})
	});
	for (const id of ['ann', 'ben']) yield* newer.ada.CreateGuest({ id, name: id });
	yield* eventually(queues('ckpt:'), (delivered) =>
		['ann', 'ben'].every((id) => delivered.includes(`Inn.GuestTableProjection/${id}`))
	);
	yield* eventually(queues('drain-lease'), (held) => held.length === 0);
	isStuck = true;
	yield* (newer.ada as unknown as Anything)['GreetGuest']!({ id: 'ann' });
	yield* eventually(queues('in:'), (waiting) => waiting.length === 1);
	yield* newer.stop;
	const older = yield* clock ? Effect.provideService(serve(), Clock.Clock, clock) : serve();
	yield* older.full;
	return older;
});

test.concurrent.each([0, 1])(
	'after the way back from version %i, a page says that it lacks a save until the server has looked twice',
	(version) =>
		run(
			Effect.gen(function* () {
				const { clock, jump } = yield* makeTime;
				const older = yield* goBackFrom(yield* openInn, version, clock);
				const page = yield* older.openPage;
				const list = Effect.provideService(page.list, Clock.Clock, clock);
				expect(yield* list).toEqual({ names: ['ann', 'ben'], isBehind: false });
				yield* jump('6 minutes');
				yield* Effect.sleep('2 seconds');
				yield* Effect.provideService(page.rename('ann', 2, 'Anna'), Clock.Clock, clock);
				expect(yield* list).toEqual({ names: ['ann', 'ben'], isBehind: true });
				yield* jump('30 seconds');
				expect(yield* eventually(list, ({ names }) => names.includes('Anna'))).toEqual({
					names: ['Anna', 'ben'],
					isBehind: true
				});
				yield* jump('30 seconds');
				expect(yield* list).toEqual({ names: ['Anna', 'ben'], isBehind: false });
				yield* Effect.provideService(page.rename('ben', 1, 'Benno'), Clock.Clock, clock);
				expect(yield* list).toEqual({ names: ['Anna', 'Benno'], isBehind: false });
			})
		),
	LONG
);

test.concurrent.each([0, 1])(
	'after the way back from version %i, a record deleted for good leaves the list and the files',
	(version) =>
		run(
			Effect.gen(function* () {
				const inn = yield* openInn;
				const older = yield* goBackFrom(inn, version);
				yield* older.ada.ArchiveGuest({ id: 'ann' });
				yield* eventually(seenIn(older), (found) => found.some((guest) => guest.archivedBy));
				yield* older.ada.DeleteGuest({ id: 'ann' });
				yield* eventually(seenIn(older), (found) => found.length === 1).pipe(
					Effect.timeout('10 seconds')
				);
				expect(yield* older.exported).toEqual(['ben']);
				expect(yield* inn.queues('in:')).toEqual(['Inn.GuestTableProjection/ann']);
			})
		),
	LONG
);

test(
	'an event of a newer release in the queue keeps no later save out of the older list',
	() =>
		run(
			Effect.gen(function* () {
				const inn = yield* openInn;
				const { serve, queues } = inn;
				const older = yield* goBackFrom(inn, 1);
				yield* older.ada.UpdateGuest({ id: 'ann', revision: 2, changes: { name: 'Anna' } });
				yield* eventually(older.guests, ([ann]) => ann?.name === 'Anna');
				expect(yield* queues('in:')).toEqual(['Inn.GuestTableProjection/ann']);
				expect(yield* eventually(older.exported, () => true)).toEqual(['Anna', 'ben']);
				yield* older.stop;
				const again = yield* serve({ version: 1, greets: true });
				expect(yield* eventually(again.exported, () => true)).toEqual(['Anna', 'ben']);
			})
		),
	LONG
);

test(
	'a record that an older or a newer release saved is right again once this one is back',
	() =>
		run(
			Effect.gen(function* () {
				const { serve } = yield* openInn;
				const one = yield* serve({ version: 1 });
				yield* one.ada.CreateGuest({ id: 'ann', name: 'Ann' });
				yield* eventually(one.guests, (found) => found.length === 1);
				yield* one.stop;
				const two = yield* serve({ version: 2 });
				yield* two.full;
				yield* two.ada.UpdateGuest({ id: 'ann', revision: 1, changes: { name: 'Anna' } });
				for (const id of ['ben', 'cem']) yield* two.ada.CreateGuest({ id, name: id });
				yield* eventually(two.guests, (found) => found.length === 3);
				yield* two.ada.ReorderGuest({ id: 'cem', after: null, before: 'ann' });
				yield* two.ada.ArchiveGuest({ id: 'cem' });
				const before = yield* eventually(
					seenIn(two),
					(found) => found[0]?.archivedBy !== undefined && found.some(({ name }) => name === 'Anna')
				);
				expect(before.map(({ id, name }) => `${id} ${name}`)).toEqual([
					'cem cem',
					'ann Anna',
					'ben ben'
				]);
				yield* two.stop;
				const gate = Latch.makeUnsafe();
				const back = yield* serve({
					version: 1,
					change: journalWith(({ page }) => ({
						page: (...asked) => Effect.andThen(gate.await, page(...asked))
					}))
				});
				yield* back.ada.UpdateGuest({ id: 'ben', revision: 1, changes: { name: 'Benno' } });
				const halfway = yield* eventually(seenIn(back), (found) => found.length === 2);
				expect(halfway.find(({ id }) => id === 'ben')?.createdAt).toBeUndefined();
				yield* gate.open;
				yield* back.full;
				expect(yield* seenIn(back)).toEqual(
					before.map((guest) => (guest.id === 'ben' ? { ...guest, name: 'Benno' } : guest))
				);
			})
		),
	LONG
);

test(
	'a record that is deleted for good while the server writes its row stays away',
	() =>
		run(
			Effect.gen(function* () {
				const { serve, rowsIn } = yield* openInn;
				const first = yield* serve();
				for (const id of ['ann', 'ben']) yield* first.ada.CreateGuest({ id, name: id });
				yield* first.ada.ArchiveGuest({ id: 'ann' });
				yield* first.stop;
				const [read, gate] = [Latch.makeUnsafe(), Latch.makeUnsafe()];
				const next = yield* serve({
					version: 1,
					change: journalWith(({ events }) => ({
						events: (ids) => Effect.tap(events(ids), () => Effect.andThen(read.open, gate.await))
					}))
				});
				yield* read.await;
				yield* next.ada.DeleteGuest({ id: 'ann' });
				yield* eventually(
					next.ada.GuestDetails({ id: 'ann' }),
					(found) => found?.deletion?.state === 'finished'
				);
				yield* eventually(next.erased('ann'), (isErased) => isErased);
				yield* gate.open;
				yield* next.full;
				expect((yield* rowsIn('Guests', 1)).map(({ id }) => id)).toEqual(['ben']);
				expect(yield* next.exported).toEqual(['ben']);
			})
		),
	LONG
);

test(
	'a record that the schema cannot read holds the files back and keeps no other one out',
	() =>
		run(
			Effect.gen(function* () {
				const { serve } = yield* openInn;
				const first = yield* serve();
				yield* first.ada.CreateGuest({ id: 'ann', name: 'Ann' });
				yield* first.stop;
				const strict = yield* serve({ version: 1, adds: 'needed' });
				yield* strict.ada.CreateGuest({ id: 'ben', name: 'Ben', level: 2 } as never);
				yield* eventually(strict.guests, (found) => found.length === 1);
				yield* eventually(
					Effect.sync(() => strict.told.filter((line) => line.includes('ann of Guests'))),
					(lines) => lines.length === 1
				);
				expect(yield* Effect.flip(strict.exported)).toBeInstanceOf(ListFilling);
				yield* strict.stop;
				const repaired = yield* serve({ version: 1, adds: 'withFirstValue' });
				expect(yield* eventually(repaired.exported, () => true)).toEqual(['Ann', 'Ben']);
			})
		),
	LONG
);

test(
	'saves on every record while the server writes the new table leave the newest row of each',
	() =>
		run(
			Effect.gen(function* () {
				const { serve, rowsIn } = yield* openInn;
				const first = yield* serve();
				const ids = Array.from({ length: 12 }, (_, nth) => `guest ${nth}`);
				yield* Effect.forEach(ids, (id) => first.ada.CreateGuest({ id, name: id }), {
					concurrency: 4
				});
				yield* first.stop;
				const next = yield* serve({
					version: 1,
					change: journalWith(({ events }) => ({
						events: (asked) => Effect.delay(events(asked), '150 millis')
					}))
				});
				yield* Effect.forEach(
					ids,
					Effect.fnUntraced(function* (id) {
						for (const revision of [1, 2, 3])
							yield* next.ada.UpdateGuest({
								id,
								revision,
								changes: { name: `${id} at ${revision}` }
							});
					}),
					{ concurrency: 'unbounded' }
				);
				yield* next.full;
				const newest = yield* eventually(seenIn(next), (found) =>
					found.every(({ name }) => String(name).endsWith('at 3'))
				);
				expect(newest).toHaveLength(12);
				yield* next.stop;
				const fresh = yield* serve({ version: 2 });
				yield* fresh.full;
				expect(yield* rowsIn('Guests', 1)).toEqual(yield* rowsIn('Guests', 2));
			})
		),
	LONG
);

test(
	'a secret that somebody has read leaves the row as it is, and its number goes on',
	() =>
		run(
			Effect.gen(function* () {
				const { client } = yield* postgres.emptyDatabase;
				const context = yield* Layer.build(client);
				const database: typeof client = Layer.succeedContext(context);
				const sql = yield* Effect.provide(SqlClient, context);
				const { ada, schema, here } = yield* Effect.map(
					openAccounts({
						store: tablesIn(database),
						host: oneProcessWith({}).pipe(Layer.provide(database), Layer.orDie) as never
					}),
					({ ada, here, AccountRecord: { schema } }) => ({ ada, here, schema })
				);
				const held = Effect.map(
					rowsAt(sql, 'Accounts'),
					([found]) => found && { row: found.row, seq: JSON.parse(found.seen)['Account/mail'] }
				);
				const password = plain('mail', 'password-1');
				yield* ada.CreateAccount({ id: 'mail', name: 'Mail', password } as never);
				const before = yield* eventually(held, (found) => found?.seq === 1);
				yield* ada.AccountSecret({ id: 'mail', field: 'password' } as never);
				expect((yield* eventually(held, (found) => found?.seq === 2))?.row).toBe(before?.row);
				yield* here(whole(listedFor(schema) ?? expect.fail('no list shows accounts')));
				expect(yield* held).toEqual({ ...before, seq: 2 });
			})
		),
	LONG
);

interface Newer {
	readonly does: string;
	readonly older: Release;
	readonly newer: Release;
	readonly event: string;
	readonly act: (client: Anything, id: string) => Effect.Effect<unknown, unknown>;
}
type Anything = Readonly<Record<string, (input: object) => Effect.Effect<unknown, unknown>>>;

const NEWER: readonly Newer[] = [
	{
		does: 'an order',
		older: { ordered: false },
		newer: { ordered: true },
		event: 'GuestReordered',
		act: ({ ReorderGuest }, id) => ReorderGuest!({ id, after: null, before: 'ann' })
	},
	{
		does: 'an action with an event of its own',
		older: {},
		newer: { greets: true },
		event: 'GuestGreeted',
		act: ({ GreetGuest }, id) => GreetGuest!({ id })
	},
	{
		does: 'a file field',
		older: {},
		newer: { adds: 'file' },
		event: 'GuestFileRequested',
		act: ({ RequestGuestFile }, id) => RequestGuestFile!({ id, field: 'paper', ...PDF })
	},
	{
		does: 'a secret',
		older: {},
		newer: { adds: 'secret' },
		event: 'GuestSecretShown',
		act: ({ GuestSecret }, id) => GuestSecret!({ id, field: 'code' })
	}
];

test.each(NEWER)(
	'after the way back from a release with $does, the file has each record',
	({ older, newer, event, act }) =>
		run(
			Effect.gen(function* () {
				const { serve } = yield* openInn;
				const first = yield* serve(older);
				for (const id of ['ann', 'ben']) yield* first.ada.CreateGuest({ id, name: id });
				yield* first.full;
				yield* first.stop;
				const next = yield* serve({ version: 1, ...newer });
				const client = next.ada as unknown as Anything;
				const code = (id: string) =>
					newer.adds === 'secret' && {
						code: { subject: `Guest/${id}`, box: 'plain."open sesame"' }
					};
				yield* client['CreateGuest']!({ id: 'dan', name: 'dan', ...code('dan') });
				yield* client['CreateGuest']!({ id: 'eve', name: 'eve', ...code('eve') });
				yield* client['UpdateGuest']!({
					id: 'ben',
					revision: 1,
					changes: { name: 'ben', ...code('ben') }
				});
				for (const id of ['ben', 'dan', 'eve']) yield* act(client, id);
				yield* client['UpdateGuest']!({
					id: 'dan',
					revision: newer.greets ? 2 : 1,
					changes: { name: 'dora' }
				});
				yield* next.stop;
				let writes = 0;
				const back = yield* serve({
					...older,
					stalled: GUEST_TABLE,
					change: ({ table }) => ({
						table: (shape) =>
							Effect.map(table(shape), (opened) => ({
								...opened,
								write: (rows) =>
									Effect.andThen(
										Effect.sync(() => (writes += 1)),
										opened.write(rows)
									)
							}))
					})
				});
				expect((yield* eventually(back.exported, () => true)).toSorted()).toEqual([
					'ann',
					'ben',
					'dora',
					'eve'
				]);
				const before = writes;
				yield* back.exported;
				expect(writes).toBe(before);
				expect(back.told.filter((line) => line.includes(event))).toEqual([
					expect.stringContaining('Guests shows 3 records')
				]);
			})
		),
	LONG
);

test(
	'a row that an older release wrote without an event is right once the newer one is back',
	() =>
		run(
			Effect.gen(function* () {
				const { serve, rowsIn } = yield* openInn;
				const newer = yield* serve({ greets: true });
				const greet = (id: string) =>
					(newer.ada as unknown as Anything)['GreetGuest']!({ id }) as Effect.Effect<unknown>;
				for (const id of ['ann', 'ben']) {
					yield* newer.ada.CreateGuest({ id, name: id });
					yield* greet(id);
				}
				yield* newer.ada.ArchiveGuest({ id: 'ben' });
				const right = yield* eventually(
					rowsIn('Guests'),
					(rows) =>
						rows.length === 2 && rows.every(({ seen }, nth) => seen.includes(`: ${nth + 2}`))
				);
				yield* newer.stop;
				const older = yield* serve({ version: 1 });
				yield* older.full;
				expect((yield* rowsIn('Guests', 1)).map(({ seen }) => seen)).toEqual([
					expect.stringContaining('1'),
					expect.stringContaining('lacks past')
				]);
				yield* older.stop;
				const again = yield* serve({ version: 1, greets: true });
				yield* again.full;
				expect(yield* rowsIn('Guests', 1)).toEqual(right);
			})
		),
	LONG
);

test(
	'a list has only the records of its own model, also beside another model with the same names',
	() =>
		run(
			Effect.gen(function* () {
				const { serve } = yield* openInn;
				const inn = yield* serve();
				for (const id of ['ann', 'ben'])
					yield* inn.ada.CreateGuest({ id, name: `${id} of the inn` });
				yield* inn.full;
				const ship = yield* serve({ model: 'Ship', lists: 'Ship' });
				yield* ship.full;
				expect(yield* ship.exported).toEqual([]);
				yield* ship.ada.CreateGuest({ id: 'zoe', name: 'zoe of the ship' });
				expect(yield* ship.exported).toEqual(['zoe of the ship']);
				expect(yield* inn.exported).toEqual(['ann of the inn', 'ben of the inn']);
				expect(yield* ship.guests).toHaveLength(1);
			})
		),
	LONG
);

test(
	'on a host with a dot in its name, the first file after a deploy has each record',
	() =>
		run(
			Effect.gen(function* () {
				const { serve } = yield* openInn;
				const host = 'acme.market/';
				const first = yield* serve({ host });
				for (const id of ['ann', 'ben', 'cem']) yield* first.ada.CreateGuest({ id, name: id });
				yield* first.stop;
				const next = yield* serve({ host, version: 1 });
				expect(yield* eventually(next.exported, () => true)).toEqual(['ann', 'ben', 'cem']);
			})
		),
	LONG
);
