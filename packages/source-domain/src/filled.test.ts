import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Latch from 'effect/Latch';
import * as Layer from 'effect/Layer';
import * as Result from 'effect/Result';
import * as Schedule from 'effect/Schedule';
import * as Schema from 'effect/Schema';
import * as Scope from 'effect/Scope';
import * as Struct from 'effect/Struct';
import { afterAll, beforeAll, expect, test } from 'vitest';
import * as Admin from '#repo/core/internal';
import { ListFilling, RecordStore } from './index.ts';
import { layerPostgres } from './postgres.ts';
import { oneProcessWith } from './testing/one-process.ts';
import { startPostgres } from './testing/postgres.ts';
import {
	carry,
	guardsLive,
	KeyRing,
	KeyRules,
	MaySeeShelves,
	Records
} from './testing/workshop.ts';

const LONG = 60_000;

const scope = Scope.makeUnsafe();
let postgres: Effect.Success<typeof startPostgres>;
beforeAll(async () => {
	postgres = await Effect.runPromise(Effect.provideService(startPostgres, Scope.Scope, scope));
}, 120_000);
afterAll(() => Effect.runPromise(Scope.close(scope, Exit.void)));

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

const Club = Schema.Struct({ id: Schema.String, name: Schema.String });

const clubsAt = ({ members = 0, clubs = 0, keys = 0 }) => {
	class ClubRecord extends Records.Aggregate('Club', {
		schema: Club,
		right: MaySeeShelves
	}) {}
	const Member = Schema.Struct({
		id: Schema.String,
		name: Schema.String,
		clubId: Schema.String.pipe(Admin.refersTo(() => ClubRecord.schema))
	});
	class MemberRecord extends Records.Aggregate('Member', {
		schema: Member,
		right: MaySeeShelves
	}) {}
	class Clubs extends Records.Resource('Clubs', {
		from: ClubRecord,
		version: clubs,
		right: MaySeeShelves,
		title: 'name'
	}) {}
	class Members extends Records.Resource('Members', {
		from: MemberRecord,
		version: members,
		right: MaySeeShelves,
		title: 'name',
		sorts: ['name'],
		exports: MaySeeShelves
	}) {}
	class Keys extends Records.Resource('Keys', {
		from: Records.ByHand({ ...KeyRules, aggregate: KeyRing, record: ({ made }) => made }),
		version: keys,
		right: MaySeeShelves,
		title: 'label',
		exports: MaySeeShelves
	}) {}
	const resources = Records.all(Clubs, Members, Keys);
	class Town extends Domain.Model('Town', resources) {}
	class TownApi extends Domain.Api('TownApi', { model: Town }) {}
	const live = resources.guards.pipe(
		Layer.provideMerge(Town.layer(resources.layer)),
		Layer.provideMerge(guardsLive)
	);
	return { TownApi, live };
};

const writingLate = Layer.effect(
	RecordStore,
	Effect.map(RecordStore, (store) =>
		RecordStore.of({
			...store,
			table: (shape) =>
				Effect.map(store.table(shape), (table) => ({
					...table,
					write: (...rows) => Effect.delay(table.write(...rows), '300 millis')
				}))
		})
	)
);

const everyMember = {
	search: '',
	filters: {},
	sort: { by: 'name', descending: false },
	fields: ['name'],
	after: null
} as const;

const openTown = Effect.gen(function* () {
	const { client } = yield* postgres.emptyDatabase;
	const database: typeof client = Layer.succeedContext(yield* Layer.build(client));
	return Effect.fnUntraced(function* (versions: Parameters<typeof clubsAt>[0] = {}, held = /^$/) {
		const server = yield* Scope.make();
		yield* Effect.addFinalizer(() => Scope.close(server, Exit.void));
		const gate = Latch.makeUnsafe();
		const { TownApi, live } = clubsAt(versions);
		const context = yield* Layer.build(
			live.pipe(
				Layer.provide(
					oneProcessWith({
						hold: (object, method) => (held.test(`${object} ${method}`) ? gate.await : Effect.void)
					}).pipe(Layer.provide(database), Layer.orDie)
				),
				Layer.provide(Layer.provide(writingLate, layerPostgres(database)))
			)
		).pipe(Scope.provide(server));
		const ada = yield* TownApi.clientInProcess.pipe(
			Effect.provide(carry('ada')),
			Effect.provide(context)
		);
		const namesIn = (asked: object = {}) =>
			Effect.map(ada.MemberExport({ ...everyMember, ...asked }), ({ rows }) =>
				rows.map(({ record }) => record['name'])
			);
		return { ada, namesIn, release: gate.open, stop: Scope.close(server, Exit.void) };
	});
});

type Town = Effect.Success<ReturnType<Effect.Success<typeof openTown>>>;

const keepThree = Effect.fnUntraced(function* ({ ada, namesIn }: Town) {
	yield* ada.CreateClub({ id: 'chess', name: 'Chess' });
	yield* Effect.forEach(['Ann', 'Ben', 'Cem'], (name) =>
		ada.CreateMember({ id: name.toLowerCase(), name, clubId: 'chess' })
	);
	yield* eventually(namesIn(), (names) => names.length === 3);
});

const eventually = <A, E>(read: Effect.Effect<A, E>, isDone: (found: A) => boolean) =>
	Effect.result(read).pipe(
		Effect.repeat({
			until: (found) => Result.isSuccess(found) && isDone(found.success),
			schedule: Schedule.spaced('20 millis')
		}),
		Effect.flatMap(Effect.fromResult),
		Effect.timeout('20 seconds')
	);

test(
	'no page of an export leaves a server whose new table is still filling, and the first one that does is whole',
	() =>
		run(
			Effect.gen(function* () {
				const serve = yield* openTown;
				const first = yield* serve();
				yield* keepThree(first);
				yield* first.stop;
				const next = yield* serve({ members: 1 }, /Member.* bfStart$/);
				for (const after of [null, 'ann'])
					expect(yield* Effect.flip(next.namesIn({ after }))).toBeInstanceOf(ListFilling);
				yield* next.release;
				expect(yield* eventually(next.namesIn(), () => true)).toEqual(['Ann', 'Ben', 'Cem']);
			})
		),
	LONG
);

test(
	'a list of names that is filling holds back the files that show those names, and no other',
	() =>
		run(
			Effect.gen(function* () {
				const serve = yield* openTown;
				const first = yield* serve();
				yield* keepThree(first);
				yield* first.stop;
				const next = yield* serve({ clubs: 1 }, /Club.* bfStart$/);
				const withClub = { fields: ['name', 'clubId'] };
				expect(yield* Effect.flip(next.namesIn(withClub))).toBeInstanceOf(ListFilling);
				expect(yield* next.namesIn()).toEqual(['Ann', 'Ben', 'Cem']);
				yield* next.release;
				const { rows } = yield* eventually(
					next.ada.MemberExport({ ...everyMember, ...withClub }),
					() => true
				);
				expect(rows.map(({ labels }) => labels)).toEqual([
					{ clubId: 'Chess' },
					{ clubId: 'Chess' },
					{ clubId: 'Chess' }
				]);
			})
		),
	LONG
);

test(
	'numbers for the rows of a file wait for a full table, and the list shows what is there meanwhile',
	() =>
		run(
			Effect.gen(function* () {
				const serve = yield* openTown;
				const first = yield* serve();
				yield* keepThree(first);
				yield* first.stop;
				const next = yield* serve({ members: 1 }, /Member.* bfStart$/);
				const membersOf = (asked: object = {}) =>
					Effect.map(
						next.ada.MemberTally({
							search: '',
							filters: {},
							by: null,
							each: { through: 'clubId', ids: ['chess'], ...asked }
						}),
						({ each = [] }) => each.map(({ now }) => now)
					);
				expect(yield* membersOf()).toEqual([0]);
				expect(yield* Effect.flip(membersOf({ isWhole: true }))).toBeInstanceOf(ListFilling);
				yield* next.release;
				expect(yield* eventually(membersOf({ isWhole: true }), () => true)).toEqual([3]);
			})
		),
	LONG
);

test(
	'a new list without records and a server that starts again with the same version export at once',
	() =>
		run(
			Effect.gen(function* () {
				const serve = yield* openTown;
				const first = yield* serve();
				const began = Date.now();
				expect(yield* eventually(first.namesIn(), () => true)).toEqual([]);
				expect(Date.now() - began).toBeLessThan(5000);
				yield* keepThree(first);
				yield* first.stop;
				const again = yield* serve();
				expect(yield* again.namesIn()).toEqual(['Ann', 'Ben', 'Cem']);
			})
		),
	LONG
);

test(
	'a record that the server cannot read yet keeps no other one out of the new table',
	() =>
		run(
			Effect.gen(function* () {
				const serve = yield* openTown;
				const first = yield* serve();
				yield* keepThree(first);
				yield* first.stop;
				const next = yield* serve({ members: 1 }, /ben bf\w+$/);
				const listed = Effect.map(
					next.ada.MemberPage({
						...Struct.pick(everyMember, ['search', 'filters', 'sort', 'after']),
						take: 25
					}),
					({ entries }) => entries.map(({ record }) => record.name)
				);
				expect(yield* eventually(listed, (names) => names.length === 2)).toEqual(['Ann', 'Cem']);
				expect(yield* Effect.flip(next.namesIn())).toBeInstanceOf(ListFilling);
				yield* next.release;
				expect(yield* eventually(next.namesIn(), () => true)).toEqual(['Ann', 'Ben', 'Cem']);
			})
		),
	LONG
);

test(
	'a record that moved to another aggregate by hand has its newest values in the new table',
	() =>
		run(
			Effect.gen(function* () {
				const serve = yield* openTown;
				const labelsIn = ({ ada }: Town) =>
					Effect.map(
						ada.KeyExport({
							...everyMember,
							sort: { by: 'id', descending: false },
							fields: ['label']
						}),
						({ rows }) => rows.map(({ record }) => record.label)
					);
				const first = yield* serve();
				for (const ringId of ['front', 'back']) {
					yield* first.ada.LabelKey({ ringId, id: 'gate', label: ringId });
					yield* eventually(labelsIn(first), ([label]) => label === ringId);
				}
				yield* first.stop;
				const next = yield* serve({ keys: 1 }, /KeyRows1.*front bf(Start|ScannerScan)$/);
				yield* Effect.sleep('1 second');
				expect(yield* Effect.flip(labelsIn(next))).toBeInstanceOf(ListFilling);
				yield* next.release;
				expect(yield* eventually(labelsIn(next), () => true)).toEqual(['back']);
			})
		),
	LONG
);
