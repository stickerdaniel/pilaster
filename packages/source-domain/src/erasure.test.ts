import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Scope from 'effect/Scope';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { PRODUCT_NAME } from '#repo/core/internal';
import { endingBefore } from './testing/ending.ts';
import {
	eventually,
	held,
	isFinished,
	keepCustomer,
	lateLines,
	LISTING,
	openDatabase,
	progressOf,
	type Database
} from './testing/erasing.ts';
import { startPostgres } from './testing/postgres.ts';
import { SECRET, type OpenShop } from './testing/shop.ts';
import { makeTime, makeTimeAt } from './testing/time.ts';

const scope = Scope.makeUnsafe();
let postgres: Effect.Success<typeof startPostgres>;
beforeAll(async () => {
	postgres = await Effect.runPromise(Effect.provideService(startPostgres, Scope.Scope, scope));
}, 120_000);
afterAll(() => Effect.runPromise(Scope.close(scope, Exit.void)));

const run = <A, E>(scenario: (database: Database) => Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(
		Effect.scoped(
			Effect.flatMap(
				Effect.suspend(() => openDatabase(postgres)),
				scenario
			)
		)
	);

const LONG = 90_000;
const quick = makeTimeAt(5);
const slow = makeTimeAt(0.01);
const LINES = `${PRODUCT_NAME}_run_lines`;
const DELETIONS = `${PRODUCT_NAME}_deletions`;
const ARCHIVED = { ...LISTING, filters: { archived: [true, false] } } as const;
const ROWS = /^Shop\.CustomerRows\d*Projection\//;
const QUEUED = /^Shop\.CustomerRows1Projection\/mug in:/;
type Client = OpenShop['ada'];

const keepCap = (client: Client) =>
	client.CreateCustomer({ id: 'cap', name: 'Cap', note: '', hidden: false });
const wakeCap = Effect.fn(function* (client: Client, revision = 1) {
	const changes = { name: `Cap ${revision + 1}` };
	const { commits } = yield* client.UpdateCustomer({ id: 'cap', revision, changes });
	return commits;
});
const ended = (client: Client, id: string) =>
	eventually(client.PilasterRunAnswer({ id }), ({ stands }) => stands._tag === 'Ended');
const listed = (client: Client, count: number) =>
	eventually(
		client.CustomerPage(ARCHIVED),
		({ entries }) => entries.length === count,
		'60 seconds'
	);
const staysEmpty = ({ places }: Database) =>
	Effect.gen(function* () {
		expect(yield* places).toEqual([]);
		yield* Effect.sleep('2 seconds');
		expect(yield* places).toEqual([]);
	});

test.concurrent(
	'after a deletion no table of the database holds a value of the record',
	() =>
		run((database) =>
			Effect.gen(function* () {
				const { ada, here } = yield* database.serve();
				yield* keepCustomer(ada, 'mug');
				yield* keepCap(ada);
				expect(yield* database.places).not.toEqual([]);
				yield* ada.DeleteCustomer({ id: 'mug' });
				yield* isFinished(ada, 'mug');
				yield* staysEmpty(database);
				yield* lateLines({ here });
				expect((yield* ada.CustomerPage(ARCHIVED)).entries).toMatchObject([
					{ record: { id: 'cap', name: 'Cap' } }
				]);
			})
		),
	LONG
);

test.concurrent(
	'no answer holds a value once the command is answered, while the values are still being removed',
	() =>
		run((database) =>
			Effect.gen(function* () {
				const gate = yield* held;
				const { ada, as } = yield* database.serve({ before: () => gate.wait });
				yield* keepCustomer(ada, 'mug');
				yield* ada.CreateOrder({
					id: 'first',
					title: 'First',
					customerId: null,
					tagIds: [],
					lines: []
				});
				const { commits: atLeast } = yield* ada.DeleteCustomer({ id: 'mug' });
				const bo = yield* as('bo');
				const choice = { field: 'customerId', search: SECRET } as const;
				const answers = yield* Effect.all([
					bo.CustomerPage(ARCHIVED, { atLeast }),
					bo.CustomerPage({ ...ARCHIVED, search: SECRET }, { atLeast }),
					bo.CustomerCount({ search: SECRET, filters: {} }, { atLeast }),
					bo.CustomerDetails({ id: 'mug' }, { atLeast }),
					bo.OrderChoices(choice, { atLeast })
				]);
				expect(JSON.stringify(answers)).not.toContain(SECRET);
				expect(answers[2]).toBe(0);
				expect(yield* progressOf(ada, 'mug')).toBe('running');
				expect(yield* database.places).not.toEqual([]);
				yield* gate.open;
				yield* isFinished(ada, 'mug');
				yield* staysEmpty(database);
			})
		),
	LONG
);

test.concurrent(
	'the search over all resources neither finds nor counts by a deleted record, while the values are still being removed',
	() =>
		run((database) =>
			Effect.gen(function* () {
				const gate = yield* held;
				const { ada, as } = yield* database.serve({ before: () => gate.wait });
				const bo = yield* as('bo');
				const answersTo = (term: string) =>
					Effect.all([ada, bo].map((client) => client.PilasterSearch({ term, only: null })));
				const found = (term: string) =>
					Effect.map(answersTo(term), (answers) =>
						answers.map(({ groups }) =>
							groups.map(({ hits, ...group }) => ({
								...group,
								hits: hits.map(({ id, title }) => ({ id, title }))
							}))
						)
					);
				const both = <Group>(...groups: readonly Group[]) => [groups, groups];
				const customer = { resource: 'Customers', count: 1, hits: [{ id: 'mug', title: SECRET }] };
				const order = { resource: 'Orders', count: 1, hits: [{ id: 'first', title: 'First' }] };

				yield* ada.CreateCustomer({ id: 'mug', name: SECRET, note: '', hidden: false });
				yield* ada.CreateOrder({
					id: 'first',
					title: 'First',
					customerId: 'mug',
					tagIds: [],
					lines: []
				});
				yield* eventually(found(SECRET), (groups) => groups.flat().length === 4);
				expect(yield* found(SECRET)).toEqual(both(customer, order));
				yield* ada.ArchiveCustomer({ id: 'mug' });
				yield* eventually(found(SECRET), (groups) => groups.flat().length === 2);
				expect(yield* found(SECRET)).toEqual(both(order));

				const { commits: atLeast } = yield* ada.DeleteCustomer({ id: 'mug' });
				yield* ada.CustomerCount({ search: '', filters: {} }, { atLeast });
				expect(yield* found(SECRET)).toEqual(both());
				expect(yield* found('first')).toEqual(both(order));
				expect(JSON.stringify(yield* answersTo('first'))).not.toContain(SECRET);
				expect(yield* progressOf(ada, 'mug')).toBe('running');
				yield* gate.open;
				yield* isFinished(ada, 'mug');
				expect(yield* found(SECRET)).toEqual(both());
			})
		),
	LONG
);

test.concurrent(
	'the history keeps one entry and an own policy runs once, also after a second Delete',
	() =>
		run((database) =>
			Effect.gen(function* () {
				const gate = yield* held;
				const farewells: string[] = [];
				const { ada } = yield* database.serve({ before: () => gate.wait, farewells });
				yield* keepCustomer(ada, 'mug');
				yield* ada.DeleteCustomer({ id: 'mug' });
				const { commits } = yield* ada.DeleteCustomer({ id: 'mug' });
				expect(commits).not.toEqual([]);
				yield* gate.open;
				yield* isFinished(ada, 'mug');
				const found = yield* ada.CustomerDetails({ id: 'mug' });
				expect(found?.history).toMatchObject([{ title: 'Deleted', person: 'Ada' }]);
				yield* Effect.sleep('1 second');
				expect(farewells).toEqual(['mug']);
			})
		),
	LONG
);

test.concurrent(
	'the lines of runs are emptied only after the deletion stands in its own table',
	() =>
		run((database) =>
			Effect.gen(function* () {
				const stood: string[][] = [];
				const { ada } = yield* database.serve({
					before: (step) => {
						if (step === 'begin') return Effect.sleep('1 second');
						if (step !== 'emptyLines') return Effect.void;
						return Effect.map(database.idsIn(DELETIONS), (ids) => void stood.push([...ids]));
					}
				});
				yield* keepCustomer(ada, 'mug');
				yield* ada.DeleteCustomer({ id: 'mug' });
				yield* eventually(
					Effect.sync(() => stood.length > 0),
					Boolean
				);
				expect(stood[0]).toEqual(['mug']);
			})
		),
	LONG
);

test.concurrent(
	'a removal that fails goes on by itself, and the server names the record',
	() =>
		run((database) =>
			Effect.gen(function* () {
				let failures = 0;
				const { ada, heard } = yield* database.serve({
					before: (step) =>
						Effect.suspend(() =>
							step === 'forgetRows' && failures++ === 0
								? Effect.die('The table is locked')
								: Effect.void
						)
				});
				yield* keepCustomer(ada, 'mug');
				yield* ada.DeleteCustomer({ id: 'mug' });
				yield* isFinished(ada, 'mug');
				expect(heard.join('\n')).toContain('Customer mug was deleted and still holds values');
				yield* staysEmpty(database);
			})
		),
	LONG
);

test.concurrent.each([
	['before they read', ['bfRead', 'bfScannerScan']],
	['before they write', ['bfPush']]
])(
	'a deletion waits for the tables of a higher version that are held back %s',
	(_, methods) =>
		run((database) =>
			Effect.gen(function* () {
				const first = yield* database.serve();
				yield* keepCustomer(first.ada, 'mug');
				yield* keepCap(first.ada);
				yield* first.ada.ArchiveCustomerOnMany({ id: 'old', chosen: { ids: ['mug', 'cap'] } });
				const before = yield* ended(first.ada, 'old');
				yield* first.stop;
				const gate = yield* held;
				const { ada } = yield* database.serve({
					version: 1,
					hold: (_, method) => (methods.includes(method) ? gate.wait : Effect.void)
				});
				yield* ada.RestoreCustomer({ id: 'cap' });
				yield* ada.DeleteCustomer({ id: 'mug' });
				yield* Effect.sleep('4 seconds');
				expect(yield* progressOf(ada, 'mug')).toBe('running');
				yield* gate.open;
				yield* isFinished(ada, 'mug', '60 seconds');
				yield* staysEmpty(database);
				expect(yield* database.placesOf('"mug"')).not.toContain(`table ${LINES}`);
				expect(yield* ended(ada, 'old')).toMatchObject({
					done: before.done,
					stands: before.stands
				});
			})
		),
	LONG
);

test.concurrent(
	'the queue of a table that was behind at the deploy holds nothing after a deletion',
	() =>
		run((database) =>
			Effect.gen(function* () {
				const first = yield* database.serve({
					hold: (object) => (ROWS.test(object) ? Effect.never : Effect.void)
				});
				yield* first.ada.CreateCustomer({ id: 'mug', name: SECRET, note: '', hidden: false });
				yield* keepCap(first.ada);
				yield* first.ada.ArchiveCustomer({ id: 'mug' });
				yield* Effect.sleep('1 second');
				yield* first.stop;
				const { ada } = yield* database.serve({ version: 1 });
				yield* wakeCap(ada);
				yield* ada.DeleteCustomer({ id: 'mug' });
				yield* isFinished(ada, 'mug', '60 seconds');
				yield* staysEmpty(database);
			})
		),
	LONG
);

test.concurrent.each([
	['the same version', 1],
	['a higher version', 2]
])(
	'a record that an older server deleted stays away when a server with %s takes up the full queue of a newer table',
	(_, version) =>
		run((database) =>
			Effect.gen(function* () {
				const { clock } = yield* quick;
				const first = yield* database.serve({ clock });
				yield* keepCustomer(first.ada, 'mug');
				yield* keepCap(first.ada);
				yield* first.stop;
				const newer = yield* database.serve({
					clock,
					version: 1,
					fillsTables: false
				});
				yield* eventually(
					database.places,
					(places) => places.filter((place) => QUEUED.test(place)).length === 3,
					'60 seconds'
				);
				yield* newer.stop;
				const older = yield* database.serve({ clock });
				yield* older.ada.DeleteCustomer({ id: 'mug' });
				yield* isFinished(older.ada, 'mug', '60 seconds');
				const left = yield* database.places;
				expect(left).toHaveLength(3);
				expect(left.every((place) => QUEUED.test(place))).toBe(true);
				yield* older.stop;
				const { ada } = yield* database.serve({ clock, version });
				yield* listed(ada, 1);
				yield* eventually(database.places, (places) => places.length === 0, '60 seconds');
				yield* staysEmpty(database);
				expect((yield* ada.CustomerPage(ARCHIVED)).entries).toMatchObject([
					{ record: { id: 'cap', name: 'Cap' } }
				]);
			})
		),
	LONG
);

test.concurrent(
	'a deletion takes the row from the tables of all versions and leaves the other rows',
	() =>
		run((database) =>
			Effect.gen(function* () {
				const { clock } = yield* quick;
				const first = yield* database.serve({ clock });
				yield* keepCustomer(first.ada, 'mug');
				yield* keepCap(first.ada);
				yield* eventually(database.idsIn('Customers'), (ids) => ids.length === 2);
				yield* first.stop;
				const second = yield* database.serve({ clock, version: 1 });
				yield* wakeCap(second.ada);
				yield* listed(second.ada, 2);
				yield* second.ada.DeleteCustomer({ id: 'mug' });
				yield* isFinished(second.ada, 'mug');
				expect(yield* database.idsIn('Customers')).toEqual(['cap']);
				expect(yield* database.idsIn('Customers.1')).toEqual(['cap']);
				yield* second.stop;
				const third = yield* database.serve({ clock, version: 2 });
				const atLeast = yield* wakeCap(third.ada, 2);
				yield* listed(third.ada, 1);
				expect((yield* third.ada.CustomerPage(ARCHIVED, { atLeast })).entries).toMatchObject([
					{ record: { id: 'cap', name: 'Cap 3' } }
				]);
				yield* staysEmpty(database);
			})
		),
	LONG
);

test.concurrent.each([['with its old table'], ['whose old table somebody dropped']])(
	'a resource with a new name %s keeps nothing of a deleted record',
	(kept) =>
		run((database) =>
			Effect.gen(function* () {
				const first = yield* database.serve();
				yield* keepCustomer(first.ada, 'mug');
				yield* keepCap(first.ada);
				yield* first.ada.RestoreCustomerOnMany({ id: 'old', chosen: { ids: ['mug'] } });
				yield* ended(first.ada, 'old');
				expect(yield* database.placesOf('mug')).toContain(`table ${LINES}`);
				yield* first.stop;
				if (kept !== 'with its old table') yield* database.sql`DROP TABLE "Customers"`;
				const { ada } = yield* database.serve({ version: 1, named: 'Clients' });
				yield* wakeCap(ada);
				yield* ada.ArchiveCustomer({ id: 'mug' });
				yield* ada.DeleteCustomer({ id: 'mug' });
				yield* isFinished(ada, 'mug');
				yield* staysEmpty(database);
				expect(yield* database.placesOf('mug')).not.toContain(`table ${LINES}`);
			})
		),
	LONG
);

test.concurrent(
	'deletions end after a rollback to a release without deletes and the way forward again',
	() =>
		run((database) =>
			Effect.gen(function* () {
				const first = yield* database.serve({ before: () => Effect.never });
				yield* keepCustomer(first.ada, 'mug');
				yield* keepCap(first.ada);
				yield* first.ada.DeleteCustomer({ id: 'mug' });
				yield* Effect.sleep('1 second');
				yield* first.stop;
				const older = yield* database.serve({ deletes: false });
				yield* wakeCap(older.ada);
				yield* Effect.exit(older.ada.CustomerDetails({ id: 'mug' }));
				yield* Effect.sleep('3 seconds');
				yield* older.stop;
				const { ada } = yield* database.serve();
				yield* isFinished(ada, 'mug', '120 seconds');
				yield* staysEmpty(database);
			})
		),
	180_000
);

test.concurrent(
	'a server that was up before a deletion got stuck ends it with its hourly look',
	() =>
		run((database) =>
			Effect.gen(function* () {
				const time = yield* makeTime;
				const newer = yield* database.serve({ clock: time.clock });
				yield* Effect.sleep('2 seconds');
				const older = yield* database.serve({
					before: (step) => (step === 'forgetRows' ? Effect.never : Effect.void)
				});
				yield* keepCustomer(older.ada, 'mug');
				yield* older.ada.DeleteCustomer({ id: 'mug' });
				yield* eventually(database.idsIn(DELETIONS), (ids) => ids.length === 1);
				yield* older.stop;
				yield* Effect.sleep('2 seconds');
				expect(yield* database.places).not.toEqual([]);
				yield* time.jump('61 minutes');
				yield* isFinished(newer.ada, 'mug', '60 seconds');
				yield* staysEmpty(database);
			})
		),
	LONG
);

test.concurrent(
	'an older server deletes a record from the table that a newer one had filled',
	() =>
		run((database) =>
			Effect.gen(function* () {
				const { clock } = yield* quick;
				const first = yield* database.serve({ clock });
				yield* keepCustomer(first.ada, 'mug');
				yield* keepCustomer(first.ada, 'cup');
				yield* keepCap(first.ada);
				yield* first.stop;
				const newer = yield* database.serve({ clock, version: 1 });
				yield* wakeCap(newer.ada);
				yield* listed(newer.ada, 3);
				yield* newer.stop;
				const older = yield* database.serve({ clock });
				yield* older.ada.DeleteCustomer({ id: 'mug' });
				yield* isFinished(older.ada, 'mug', '60 seconds');
				expect(yield* database.idsIn('Customers.1')).toEqual(['cap', 'cup']);
				yield* older.stop;
				const stuck = yield* database.serve({ clock, before: () => Effect.never });
				yield* stuck.ada.DeleteCustomer({ id: 'cup' });
				yield* Effect.sleep('1 second');
				yield* stuck.stop;
				const { ada } = yield* database.serve({ clock, version: 1 });
				yield* wakeCap(ada, 2);
				yield* isFinished(ada, 'cup', '60 seconds');
				yield* eventually(database.places, (places) => places.length === 0, '60 seconds');
				yield* staysEmpty(database);
				expect(yield* database.idsIn('Customers.1')).toEqual(['cap']);
			})
		),
	LONG
);

test.concurrent(
	'a change that was on its way at a deploy stands in the list and in the history',
	() =>
		run((database) =>
			Effect.gen(function* () {
				const { clock } = yield* quick;
				let isHeld = false;
				const first = yield* database.serve({
					clock,
					hold: (object) => (isHeld && ROWS.test(object) ? Effect.never : Effect.void)
				});
				yield* keepCap(first.ada);
				yield* eventually(database.idsIn('Customers'), (ids) => ids.length === 1);
				isHeld = true;
				yield* wakeCap(first.ada);
				yield* Effect.sleep('1 second');
				yield* first.stop;
				const { ada } = yield* database.serve({ clock, version: 1 });
				const found = yield* eventually(
					ada.CustomerPage(LISTING),
					({ entries }) => entries[0]?.record.name === 'Cap 2',
					'60 seconds'
				);
				expect(found.entries).toHaveLength(1);
				expect((yield* ada.CustomerDetails({ id: 'cap' }))?.history).toHaveLength(2);
			})
		),
	LONG
);

test.concurrent(
	'a deletion takes the record from a run that ended and from one under way, and the counts stay',
	() =>
		run((database) =>
			Effect.gen(function* () {
				const gate = yield* held;
				let isHeld = false;
				const { ada } = yield* database.serve({
					hold: (object) =>
						isHeld && object === 'Shop.CustomerAggregate/cup' ? gate.wait : Effect.void
				});
				yield* keepCustomer(ada, 'mug');
				yield* keepCap(ada);
				yield* ada.ArchiveCustomerOnMany({ id: 'past', chosen: { ids: ['mug', 'cap'] } });
				const past = yield* ended(ada, 'past');
				const { commits } = yield* ada.CreateCustomer({
					id: 'cup',
					name: 'Cup',
					note: '',
					hidden: false
				});
				yield* ada.CustomerPage(LISTING, { atLeast: commits });
				isHeld = true;
				yield* ada.ArchiveCustomerOnMany({ id: 'now', chosen: { ids: ['mug', 'cup'] } });
				yield* ada.DeleteCustomer({ id: 'mug' });
				yield* gate.open;
				yield* isFinished(ada, 'mug', '60 seconds');
				const now = yield* ended(ada, 'now');
				expect(now.leftOut.reduce((sum, { count }) => sum + count, now.done)).toBe(2);
				expect(yield* ended(ada, 'past')).toMatchObject({ done: past.done, stands: past.stands });
				expect(yield* database.placesOf('mug')).not.toContain(`table ${LINES}`);
				yield* staysEmpty(database);
			})
		),
	LONG
);

test.concurrent(
	'a deleted record leaves a lens, and the runs that a person started from this lens',
	() =>
		run((database) =>
			Effect.gen(function* () {
				const gate = yield* held;
				let isHeld = false;
				const { ada } = yield* database.serve({
					hold: (object) =>
						isHeld && object === 'Shop.CustomerAggregate/cap' ? gate.wait : Effect.void
				});
				const shelved = { search: '', filters: {}, lens: 'Shelved' } as const;
				const lensPage = { ...LISTING, ...shelved };
				yield* keepCustomer(ada, 'mug');
				yield* keepCap(ada);
				const { commits: atLeast } = yield* ada.ArchiveCustomer({ id: 'cap' });
				expect((yield* ada.CustomerPage(lensPage, { atLeast })).entries).toHaveLength(2);
				yield* ada.ArchiveCustomerOnMany({ id: 'past', chosen: shelved });
				const past = yield* ended(ada, 'past');
				expect(yield* database.placesOf('mug')).toContain(`table ${LINES}`);

				isHeld = true;
				yield* ada.DeleteCustomerOnMany({ id: 'now', chosen: shelved });
				yield* isFinished(ada, 'mug', '60 seconds');
				const { entries } = yield* ada.CustomerPage(lensPage);
				expect(entries).toMatchObject([{ record: { id: 'cap', name: 'Cap' } }]);
				expect(yield* ada.CustomerCount(shelved)).toBe(1);
				expect(yield* database.placesOf('mug')).not.toContain(`table ${LINES}`);
				yield* staysEmpty(database);
				isHeld = false;
				yield* gate.open;
				yield* isFinished(ada, 'cap', '60 seconds');
				expect(yield* ended(ada, 'now')).toMatchObject({ done: 2, stands: { how: 'done' } });
				expect(yield* ended(ada, 'past')).toMatchObject({ done: past.done, stands: past.stands });
				expect((yield* ada.CustomerPage(lensPage)).entries).toEqual([]);
			})
		),
	LONG
);

test.concurrent(
	'one run deletes twelve archived records, and two more go at the same time',
	() =>
		run((database) =>
			Effect.gen(function* () {
				const { ada } = yield* database.serve();
				const ids = Array.from({ length: 12 }, (_, index) => `mug-${index}`);
				const alone = ['cup', 'jug'];
				yield* Effect.forEach([...ids, ...alone], (id) => keepCustomer(ada, id), {
					concurrency: 4,
					discard: true
				});
				yield* ada.DeleteCustomerOnMany({ id: 'clear', chosen: { ids } });
				yield* Effect.forEach(alone, (id) => ada.DeleteCustomer({ id }), {
					concurrency: 'unbounded'
				});
				expect(yield* ended(ada, 'clear')).toMatchObject({ done: 12, stands: { how: 'done' } });
				yield* Effect.forEach([...ids, ...alone], (id) => isFinished(ada, id, '60 seconds'));
				yield* staysEmpty(database);
				expect((yield* ada.CustomerPage(ARCHIVED)).entries).toEqual([]);
			})
		),
	LONG
);

test.concurrent(
	'a server that ends in the middle of a deletion leaves the rest to the next one',
	() =>
		run((database) =>
			Effect.gen(function* () {
				const ending = endingBefore(4);
				const first = yield* database.serve({ ending });
				yield* keepCustomer(first.ada, 'mug');
				yield* Effect.sleep('1 second');
				yield* ending.begin;
				yield* Effect.forkChild(Effect.exit(first.ada.DeleteCustomer({ id: 'mug' })));
				yield* ending.ended;
				yield* Effect.forkDetach(first.stop);
				const { ada } = yield* database.serve();
				yield* isFinished(ada, 'mug', '60 seconds');
				yield* staysEmpty(database);
			})
		),
	LONG
);

test.concurrent(
	'a record that was deleted on a server without the policy stays unfinished, and a second Delete finishes it once the policy is back',
	() =>
		run((database) =>
			Effect.gen(function* () {
				const broken = yield* database.serve({ erases: false });
				yield* keepCustomer(broken.ada, 'mug');
				yield* broken.ada.DeleteCustomer({ id: 'mug' });
				yield* Effect.sleep('3 seconds');
				expect(yield* progressOf(broken.ada, 'mug')).toBe('running');
				yield* broken.stop;
				const { clock } = yield* slow;
				const { ada } = yield* database.serve({ clock });
				expect(yield* progressOf(ada, 'mug')).toBe('running');
				yield* ada.DeleteCustomer({ id: 'mug' });
				yield* isFinished(ada, 'mug');
				yield* staysEmpty(database);
			})
		),
	LONG
);

test.concurrent(
	'a runner of the cluster leaves an unfinished deletion to the server',
	() =>
		run((database) =>
			Effect.gen(function* () {
				const broken = yield* database.serve({ erases: false });
				yield* keepCustomer(broken.ada, 'mug');
				yield* broken.ada.DeleteCustomer({ id: 'mug' });
				yield* eventually(database.idsIn(DELETIONS), (ids) => ids.length === 1);
				yield* broken.stop;
				const runner = yield* database.serve({ onRunner: true });
				yield* Effect.sleep('4 seconds');
				expect(yield* progressOf(runner.ada, 'mug')).toBe('running');
				expect(runner.heard.join()).not.toContain('Their removal goes on');
				yield* runner.stop;
				const { ada } = yield* database.serve();
				yield* isFinished(ada, 'mug');
				yield* staysEmpty(database);
			})
		),
	LONG
);

test.concurrent(
	'a second Delete goes on at once while the first try hangs',
	() =>
		run((database) =>
			Effect.gen(function* () {
				let tries = 0;
				const { clock } = yield* slow;
				const { ada } = yield* database.serve({
					clock,
					before: (step) =>
						Effect.suspend(() =>
							step === 'forgetRows' && tries++ === 0 ? Effect.never : Effect.void
						)
				});
				yield* keepCustomer(ada, 'mug');
				yield* ada.DeleteCustomer({ id: 'mug' });
				yield* eventually(
					Effect.sync(() => tries),
					(count) => count === 1
				);
				expect(yield* progressOf(ada, 'mug')).toBe('running');
				yield* ada.DeleteCustomer({ id: 'mug' });
				yield* isFinished(ada, 'mug');
				yield* staysEmpty(database);
			})
		),
	LONG
);
