import * as Clock from 'effect/Clock';
import * as Deferred from 'effect/Deferred';
import type * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Layer from 'effect/Layer';
import * as Schedule from 'effect/Schedule';
import * as Scope from 'effect/Scope';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { eventually, LISTING, openDatabase } from '../testing/erasing.ts';
import { oneProcessWith } from '../testing/one-process.ts';
import { startPostgres, tablesIn } from '../testing/postgres.ts';
import { makeTime } from '../testing/time.ts';
import {
	EMPTY,
	keyIn,
	makeBucket,
	openTools,
	PDF,
	PHOTO,
	requested,
	SMALL,
	type OpenTools,
	type Release
} from '../testing/tools.ts';

const scope = Scope.makeUnsafe();
let postgres: Effect.Success<typeof startPostgres>;
beforeAll(async () => {
	postgres = await Effect.runPromise(Effect.provideService(startPostgres, Scope.Scope, scope));
}, 120_000);
afterAll(() => Effect.runPromise(Scope.close(scope, Exit.void)));

const LONG = 60_000;

const begin = Effect.gen(function* () {
	const { database, placesOf, atRest } = yield* openDatabase(postgres);
	const { clock, jump } = yield* makeTime;
	const { files, state, store } = makeBucket();
	const serve = Effect.fn(function* (release: Release = {}) {
		const own = yield* Scope.make();
		yield* Effect.addFinalizer(() => Scope.close(own, Exit.void));
		const tools = yield* openTools({
			files: store,
			store: tablesIn(database),
			host: oneProcessWith({}).pipe(Layer.provide(database), Layer.orDie),
			clock,
			...release
		}).pipe(Scope.provide(own));
		return { ...tools, stop: Scope.close(own, Exit.void) };
	});
	const kept = Effect.fn(function* (...given: Parameters<typeof requested>) {
		const file = yield* requested(...given);
		files.add(file.key);
		return file;
	});
	const later = Effect.fn(function* (by: Duration.Input) {
		yield* Effect.sleep('1 second');
		yield* atRest;
		yield* jump(by);
		yield* Effect.sleep('1 second');
	});
	const inDays = (isSo: () => boolean) =>
		Effect.suspend(() => (isSo() ? Effect.void : Effect.fail('not yet'))).pipe(
			Effect.tapError(() => jump('26 hours')),
			Effect.retry({ schedule: Schedule.spaced('1 second'), times: 30 })
		);
	const gone = (key: string) => inDays(() => !files.has(key));
	return { atRest, clock, files, gone, inDays, jump, kept, later, placesOf, serve, state };
});
type Begun = Effect.Success<typeof begin>;

const run = <A, E>(scenario: (begun: Begun) => Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(
		Effect.scoped(
			Effect.flatMap(begin, (begun) =>
				Effect.provideService(scenario(begun), Clock.Clock, begun.clock)
			)
		)
	);

type Client = OpenTools['ada'];
const deleted = Effect.fn(function* (client: Client, id: string) {
	yield* client.ArchiveTool({ id });
	yield* client.DeleteTool({ id });
});
const deletionOf = (client: Client, id: string) =>
	Effect.map(client.ToolDetails({ id }), (found) => found?.deletion?.state);
const isDeleted = (client: Client, id: string) =>
	eventually(deletionOf(client, id), (state) => state === 'finished');

test.concurrent(
	'a file stays when a release renames its field',
	() =>
		run(({ files, gone, kept, later, serve }) =>
			Effect.gen(function* () {
				const first = yield* serve();
				const manual = yield* kept(first.ada, 'drill');
				yield* first.ada.CreateTool({ id: 'drill', ...EMPTY, manual });
				yield* first.stop;
				const { ada } = yield* serve({ named: 'renamed' });
				yield* ada.UpdateTool({ id: 'drill', revision: 1, changes: { name: 'Saw' } });
				const left = yield* kept(ada, 'drill', 'gallery.file');
				yield* later('60 hours');
				yield* gone(left.key);
				expect([...files]).toEqual([manual.key]);
			})
		),
	LONG
);

test.concurrent.for([
	{
		what: 'file',
		field: 'manual',
		old: PDF,
		fresh: { type: PDF.type, size: 400 },
		most: 'This field takes a file of up to 500 B.',
		named: 'Name the file Manual.'
	},
	{
		what: 'picture',
		field: 'photo',
		old: PHOTO,
		fresh: { type: PHOTO.type, size: 400_000, small: SMALL },
		most: 'This field takes a file of up to 1 MB.',
		named: 'Name the file Photo.'
	}
] as const)(
	'an old $what stays when a release asks for a smaller one with another name',
	{ timeout: LONG },
	({ field, old, fresh, most, named }) =>
		run(({ serve }) =>
			Effect.gen(function* () {
				const first = yield* serve();
				const asked = { id: 'drill', field } as const;
				const small = field === 'photo' ? { small: SMALL } : {};
				const { reply } = yield* first.ada.RequestToolFile({ ...asked, ...old, ...small });
				const held = { key: reply.key, name: 'Old', ...old };
				yield* first.ada.CreateTool({ id: 'drill', ...EMPTY, [field]: held });
				yield* first.stop;

				const { ada } = yield* serve({ named: 'strict' });
				const { commits } = yield* ada.UpdateTool({
					id: 'drill',
					revision: 1,
					changes: { name: 'Saw' }
				});
				const found = yield* ada.ToolDetails({ id: 'drill' }, { atLeast: commits });
				expect(found?.record).toMatchObject({ name: 'Saw', [field]: held });
				expect(yield* ada.ToolFile({ id: 'drill', key: held.key })).toMatchObject({ name: 'Old' });
				expect(
					yield* Effect.flip(ada.RequestToolFile({ ...asked, ...old, ...small }))
				).toMatchObject({ _tag: 'FileRefused', text: most });
				const next = yield* ada.RequestToolFile({ ...asked, ...fresh });
				const { type, size } = fresh;
				const file = { key: next.reply.key, name: 'New', type, size };
				const save = ada.UpdateTool({ id: 'drill', revision: 2, changes: { [field]: file } });
				expect(String(yield* Effect.flip(Effect.sandbox(save)))).toContain(named);
			})
		)
);

test.concurrent.for([
	{
		why: 'lacks one of its choices',
		before: { named: 'broken', more: { state: 'broken' } },
		unfit: { named: 'used', more: { state: 'used' } },
		after: { named: 'broken', more: { state: 'new' } }
	},
	{
		why: 'adds a field without a first value',
		before: { named: 'first', more: {} },
		unfit: { named: 'unfilled', more: { serial: 'x' } },
		after: { named: 'filled', more: { serial: 'x' } }
	}
] as const)(
	'a record with files outlives a release that $why',
	{ timeout: LONG },
	({ before, unfit, after }) =>
		run(({ files, gone, jump, kept, serve }) =>
			Effect.gen(function* () {
				const first = yield* serve(before);
				const manual = yield* kept(first.ada, 'drill');
				yield* first.ada.CreateTool({ id: 'drill', ...EMPTY, ...before.more, manual });
				const left = yield* kept(first.ada, 'drill');
				yield* first.stop;
				yield* jump('26 hours');

				const { ada, as, here, stop, ToolRecord } = yield* serve(unfit);
				const records = yield* here(ToolRecord);
				const fails = <A, E>(asked: Effect.Effect<A, E>) =>
					Effect.map(Effect.exit(asked), (answer) => expect(Exit.isFailure(answer)).toBe(true));
				yield* fails(here(records.send(new ToolRecord.Sweep({ id: 'drill' }))));
				yield* fails(ada.RequestToolFile({ id: 'drill', field: 'manual', ...PDF }));
				yield* fails((yield* as('bo')).CreateTool({ id: 'drill', ...EMPTY, ...unfit.more }));
				yield* stop;

				const last = yield* serve(after);
				const bo = yield* last.as('bo');
				const taken = bo.CreateTool({ id: 'drill', ...EMPTY, ...after.more });
				expect(yield* Effect.flip(taken)).toMatchObject({ _tag: 'RecordExists' });
				yield* last.ada.UpdateTool({ id: 'drill', revision: 1, changes: { name: 'Saw' } });
				yield* last.ada.ArchiveTool({ id: 'drill' });
				yield* gone(left.key);
				expect([...files]).toEqual([manual.key]);
			})
		)
);

test.concurrent(
	'the table finds a record by the name of its file, and by neither its type nor its key',
	() =>
		run(({ kept, serve }) =>
			Effect.gen(function* () {
				const { ada } = yield* serve();
				const manual = yield* kept(ada, 'drill', 'manual', 'Bohrer.pdf');
				yield* ada.CreateTool({ id: 'saw', ...EMPTY });
				const { commits: atLeast } = yield* ada.CreateTool({ id: 'drill', ...EMPTY, manual });
				const found = (asked: object) =>
					Effect.map(ada.ToolPage({ ...LISTING, ...asked }, { atLeast }), ({ entries }) =>
						entries.map(({ record }) => [record.id, record.manual])
					);
				const drill = [['drill', manual]];
				expect(yield* found({ search: 'bohr' })).toEqual(drill);
				expect(yield* found({ filters: { manual: [{ contains: 'bohr' }] } })).toEqual(drill);
				expect(yield* found({ filters: { manual: [null] } })).toEqual([['saw', null]]);
				expect(yield* found({ search: 'application/pdf' })).toEqual([]);
				expect(yield* found({ search: manual.key })).toEqual([]);
			})
		),
	LONG
);

test.concurrent(
	'a file that nobody saved goes although the server ended in between',
	() =>
		run(({ atRest, files, gone, jump, kept, serve }) =>
			Effect.gen(function* () {
				const first = yield* serve();
				const { key } = yield* kept(first.ada, 'drill');
				yield* atRest;
				yield* first.stop;
				yield* jump('26 hours');
				expect(files.has(key)).toBe(true);
				yield* serve();
				yield* gone(key);
			})
		),
	LONG
);

test.concurrent(
	'a storage that is down keeps the file, the record can be saved, and the file goes later',
	() =>
		run(({ files, gone, inDays, kept, serve, state }) =>
			Effect.gen(function* () {
				const { ada } = yield* serve();
				const { key } = yield* kept(ada, 'drill');
				state.isDown = true;
				yield* inDays(() => state.refused > 0);
				yield* ada.CreateTool({ id: 'drill', ...EMPTY });
				yield* eventually(ada.ToolPage(LISTING), ({ entries }) => entries.length === 1);
				expect(files.has(key)).toBe(true);
				state.isDown = false;
				yield* gone(key);
			})
		),
	LONG
);

test.concurrent(
	'the deletion for good leaves no file of the record, and no name of one',
	() =>
		run(({ atRest, files, kept, later, placesOf, serve }) =>
			Effect.gen(function* () {
				const first = yield* serve({ sweeps: false });
				const { ada, here, ToolRecord } = first;
				const other = yield* kept(ada, 'mugs');
				yield* ada.CreateTool({ id: 'mugs', ...EMPTY, manual: other });
				yield* kept(ada, 'mug');
				const replaced = yield* kept(ada, 'mug');
				const manual = yield* kept(ada, 'mug');
				yield* ada.CreateTool({ id: 'mug', ...EMPTY, manual: { ...replaced, name: 'secret.pdf' } });
				yield* ada.UpdateTool({ id: 'mug', revision: 1, changes: { manual } });
				const imported = { key: keyIn('cup', 'x'), name: 'secret.pdf', ...PDF };
				files.add(imported.key);
				const record = { id: 'cup', ...EMPTY, isHidden: false, manual: imported };
				const by = { id: 'script', name: 'Script' };
				const records = yield* here(ToolRecord);
				yield* here(
					records.import(
						'cup',
						[new ToolRecord.Created({ record: { ...record, revision: 1, archived: false }, by })],
						{ commandId: 'import', expectedVersion: 0 }
					)
				);
				yield* atRest;
				yield* first.stop;
				const next = yield* serve({ named: 'renamed' });
				expect(yield* placesOf('secret.pdf')).not.toEqual([]);
				for (const id of ['mug', 'cup']) yield* deleted(next.ada, id);
				yield* isDeleted(next.ada, 'cup');
				yield* later('71 minutes');
				yield* isDeleted(next.ada, 'mug');
				expect([...files]).toEqual([other.key]);
				yield* Effect.sleep('2 seconds');
				expect(yield* placesOf('secret.pdf')).toEqual([]);
				const receipts = /^Shed\.ToolAggregate\/mug decided:/;
				const keys = yield* placesOf(keyIn('mug', ''));
				expect(keys.filter((place) => !receipts.test(place))).toEqual([]);
				expect(yield* placesOf(keyIn('cup', ''))).toEqual([]);
			})
		),
	LONG
);

test.concurrent(
	'a file that arrives by an earlier address is gone when the record counts as removed',
	() =>
		run(({ files, kept, later, serve }) =>
			Effect.gen(function* () {
				const first = yield* serve();
				const { key } = yield* kept(first.ada, 'drill');
				yield* first.ada.CreateTool({ id: 'drill', ...EMPTY });
				yield* deleted(first.ada, 'drill');
				yield* eventually(
					Effect.sync(() => files.size),
					(size) => size === 0
				);
				yield* later('60 minutes');
				yield* first.stop;
				const { ada } = yield* serve();
				yield* later('9 minutes');
				files.add(key);
				expect(yield* deletionOf(ada, 'drill')).toBe('running');
				yield* later('2 minutes');
				yield* isDeleted(ada, 'drill');
				expect([...files]).toEqual([]);
			})
		),
	LONG
);

test.concurrent(
	'a file that arrives during a slow removal is gone when the record counts as removed',
	() =>
		run(({ files, jump, kept, later, serve, state }) =>
			Effect.gen(function* () {
				const { ada } = yield* serve();
				yield* ada.CreateTool({ id: 'drill', ...EMPTY });
				const { key } = yield* kept(ada, 'drill');
				yield* later('65 minutes');
				const arrived = yield* Deferred.make<void>();
				state.emptied = Effect.gen(function* () {
					state.emptied = Effect.void;
					files.add(key);
					yield* jump('6 minutes');
					yield* Deferred.succeed(arrived, undefined);
				});
				yield* deleted(ada, 'drill');
				yield* Deferred.await(arrived);
				yield* isDeleted(ada, 'drill');
				expect([...files]).toEqual([]);
			})
		),
	LONG
);

test.concurrent(
	'a storage that is down holds the deletion until it is back',
	() =>
		run(({ files, kept, later, serve, state }) =>
			Effect.gen(function* () {
				const { ada } = yield* serve();
				const manual = yield* kept(ada, 'drill');
				yield* ada.CreateTool({ id: 'drill', ...EMPTY, manual });
				yield* later('2 hours');
				state.isDown = true;
				yield* deleted(ada, 'drill');
				yield* eventually(
					Effect.sync(() => state.refused),
					(refused) => refused > 0
				);
				expect(yield* deletionOf(ada, 'drill')).toBe('running');
				expect([...files]).toEqual([manual.key]);
				state.isDown = false;
				yield* later('1 hour');
				yield* isDeleted(ada, 'drill');
				expect([...files]).toEqual([]);
			})
		),
	LONG
);
