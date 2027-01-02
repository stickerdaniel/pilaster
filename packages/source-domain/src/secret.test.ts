import * as Domain from '@alchemy.run/domain';
import { toToolkit } from '@alchemy.run/domain/Ai';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Fiber from 'effect/Fiber';
import * as Result from 'effect/Result';
import * as Schema from 'effect/Schema';
import * as Scope from 'effect/Scope';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import * as Admin from '#repo/core/internal';
import { decisionOn } from './origin.ts';
import {
	Contract,
	openAccounts,
	plain,
	Records,
	SignContract,
	type OpenAccounts
} from './testing/accounts.ts';
import { layerSecrets } from './secret-keys.ts';
import { markedBy } from './secret-marks.ts';
import { databaseForgettingRuns, eventually, openPlaces } from './testing/erasing.ts';
import { TABLE } from '@alchemy.run/effect-cluster/ObjectHost';
import * as Redacted from 'effect/Redacted';
import * as Option from 'effect/Option';
import * as Stream from 'effect/Stream';
import type { SqlClient } from 'effect/sql/SqlClient';
import type * as Duration from 'effect/Duration';
import * as Layer from 'effect/Layer';
import { durableProcessWith } from './testing/one-process.ts';
import { startPostgres, tablesIn } from './testing/postgres.ts';
import { makeTime } from './testing/time.ts';

const scope = Scope.makeUnsafe();
let postgres: Effect.Success<typeof startPostgres>;
beforeAll(async () => {
	postgres = await Effect.runPromise(Effect.provideService(startPostgres, Scope.Scope, scope));
}, 120_000);
afterAll(() => Effect.runPromise(Scope.close(scope, Exit.void)));

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

type Client = OpenAccounts['ada'];

const FIRST = 'Quagmire-first-word';
const SECOND = 'Quagmire-second-word';
const Pin = Domain.Sealed(Schema.String);
const MARKER = 'Quagmire';
const LISTING = {
	search: '',
	filters: { archived: [true, false] },
	sort: { by: 'id', descending: false },
	take: 25,
	after: null
} as const;

const create = (client: Client, id: string, more: object = {}) =>
	client.CreateAccount({ id, name: `Mail ${id}`, password: plain(id, FIRST), ...more } as never);
const change = (client: Client, id: string, revision: number, changes: object) =>
	client.UpdateAccount({ id, revision, changes } as never);
type Commits = Effect.Success<ReturnType<typeof create>>['commits'];
const detailsOf = (client: Client, id: string, atLeast: Commits) =>
	client.AccountDetails({ id }, { atLeast });
const stateOf = ({ AccountRecord, here }: OpenAccounts, id: string) =>
	Effect.map(
		here(
			Effect.flatMap(
				AccountRecord as never as Effect.Effect<{
					readonly get: (id: string) => Effect.Effect<{ readonly record: Held } | null>;
				}>,
				(accounts) => accounts.get(id)
			)
		),
		(held) => held?.record
	);
interface Box {
	readonly subject: string;
	readonly box: string;
}
interface Held {
	readonly password: Box | null;
	readonly recovery: Box | null;
}
const boxPartsOf = (accounts: OpenAccounts, id: string) =>
	Effect.map(stateOf(accounts, id), (record) => record?.password?.box.split('.') ?? []);

const textOf = (exit: Exit.Exit<unknown, unknown>) =>
	Exit.isFailure(exit) ? `${String(exit.cause)} ${JSON.stringify(exit)}` : 'answered';

test('a password is sealed, and no answer, table, event, log or span holds it', () =>
	run(
		Effect.gen(function* () {
			const { database, serve } = yield* openBoth;
			const accounts = yield* serve();
			const { ada } = accounts;
			const made = yield* create(ada, 'post');
			const changed = yield* change(ada, 'post', 1, { password: plain('post', SECOND) });
			yield* accounts.here(
				Effect.flatMap(Contract, ({ send }) =>
					send(new SignContract({ id: 'c1', pin: Pin.plain('c1', FIRST) }))
				)
			);
			const own = yield* ada.SetPassword({ id: 'post', password: plain('post', FIRST) } as never);
			const read = yield* ada.AccountSecret(
				{ id: 'post', field: 'password' },
				{ atLeast: own.commits }
			);
			expect(read && Redacted.value(read)).toBe(FIRST);
			const atLeast = own.commits;
			const answers = yield* Effect.all([
				Effect.succeed([made, changed, own]),
				ada.AccountPage(LISTING, { atLeast }),
				ada.AccountDetails({ id: 'post', past: 1 }, { atLeast }),
				ada.AccountTally({ search: '', filters: {}, by: null }, { atLeast }),
				ada.PilasterSearch({ term: 'Mail', only: null }, { atLeast })
			]);
			const [, , ciphertext = ''] = yield* boxPartsOf(accounts, 'post');
			expect(ciphertext).not.toBe('');
			const told = JSON.stringify(answers);
			expect(told).toContain('Mail post');
			expect(told).not.toContain(MARKER);
			expect(told).not.toContain(ciphertext);
			expect(yield* database.placesOf(MARKER)).toEqual([]);
			expect((yield* database.placesOf('Mail post')).length).toBeGreaterThan(0);
			expect(
				(yield* database.placesOf(ciphertext)).filter((place) => place.startsWith('table'))
			).toEqual([]);
			expect(accounts.heard.join('\n')).not.toContain(MARKER);
			const spans = accounts.spans();
			expect(spans.length).toBeGreaterThan(0);
			expect(spans.filter((span) => span.includes(MARKER))).toEqual([]);
		})
	));

test('each reader gets a mark, which another password changes and an empty one leaves out', () =>
	run(
		Effect.gen(function* () {
			const accounts = yield* openAccounts();
			const { ada } = accounts;
			yield* create(ada, 'post');
			const { commits } = yield* create(ada, 'bank', { password: null });
			const markIn = Effect.fn(function* (id: string, atLeast = commits) {
				const { entries } = yield* ada.AccountPage(LISTING, { atLeast });
				const row = entries.find(({ record }) => record.id === id)?.record.password;
				const found = yield* detailsOf(ada, id, atLeast);
				expect(found?.record.password).toEqual(row);
				return row as unknown;
			});
			const [first, empty] = [yield* markIn('post'), yield* markIn('bank')];
			expect(first).toBe(`sealed.${(yield* boxPartsOf(accounts, 'post'))[1]}`);
			expect(empty).toBeNull();
			const again = yield* change(ada, 'post', 1, { password: plain('post', FIRST) });
			expect(yield* markIn('post', again.commits)).not.toEqual(first);
		})
	));

test('a lens, a message to an open page, a notice and the tools of an agent have the mark at most', () =>
	run(
		Effect.gen(function* () {
			const accounts = yield* openAccounts();
			const { ada, here, SafeApi } = accounts;
			const made = yield* create(ada, 'post');
			const lens = yield* ada.AccountPage({ ...LISTING, filters: {}, lens: 'Letters' } as never, {
				atLeast: made.commits
			});
			const mark = `sealed.${(yield* boxPartsOf(accounts, 'post'))[1]}`;
			expect(lens.entries.map(({ record }) => record.password as unknown)).toEqual([mark]);

			const messages = yield* Effect.forkScoped(
				ada.AccountChanges.watch('post').pipe(Stream.take(2), Stream.runCollect)
			);
			yield* Effect.sleep('100 millis');
			const changed = yield* change(ada, 'post', 1, { password: plain('post', SECOND) });
			const heard = yield* Fiber.join(messages);
			yield* here(
				Effect.flatMap(Records.Notices, ({ send }) =>
					send({
						id: 'look',
						to: { person: 'ada' },
						text: 'Look at the mail',
						opens: { resourceName: 'Accounts', id: 'post' }
					})
				)
			);
			const pulse = yield* ada.PilasterPulse({ desk: null, notices: true });
			expect(pulse.notices?.list).toHaveLength(1);

			const { toolkit, layer } = toToolkit(SafeApi, {
				expose: ['AccountPage', 'AccountDetails', 'UpdateAccount'],
				headers: Effect.succeed({ person: 'ada' })
			});
			const tool = (name: string, input: object) =>
				Effect.gen(function* () {
					const { handle } = yield* toolkit;
					const answers = yield* handle(`SafeApi_${name}` as never, { input } as never);
					return JSON.stringify(yield* Stream.runCollect(answers));
				}).pipe(Effect.provide(layer), here);
			yield* ada.AccountDetails({ id: 'post' }, { atLeast: changed.commits });
			const answers = [
				yield* tool('AccountPage_ask', { ...LISTING, filters: {} }),
				yield* tool('AccountDetails_ask', { id: 'post' }),
				yield* tool('UpdateAccount_send', {
					id: 'post',
					revision: 2,
					changes: { name: 'Mail two' }
				})
			];
			const [, second = '', ciphertext = ''] = yield* boxPartsOf(accounts, 'post');
			for (const answer of answers.slice(0, 2)) expect(answer).toContain(`sealed.${second}`);
			expect(answers[2]).toContain('commits');
			const told = JSON.stringify([lens, heard, pulse, answers]);
			expect(told).not.toContain(MARKER);
			expect(ciphertext).not.toBe('');
			expect(told).not.toContain(ciphertext);
			expect(JSON.stringify([heard, pulse])).not.toContain('sealed.');
		})
	));

describe('the server refuses', () => {
	const refusedBy = (sent: Effect.Effect<unknown, unknown>, ...says: readonly string[]) =>
		Effect.map(Effect.exit(sent), (exit) => {
			const text = textOf(exit);
			expect(text).not.toBe('answered');
			for (const part of says) expect(text).toContain(part);
			expect(text).not.toContain(MARKER);
		});

	test.each([
		['a value that does not fit', plain('post', 'short'), 'password holds a value that its schema'],
		[
			'a value whose check breaks',
			plain('post', `${MARKER}-unreadable`),
			'password holds a value that its schema'
		],
		['a sealed one', { subject: 'Account/post', box: `v1.a.${MARKER}` }, 'password takes a new'],
		['one for another record', plain('bank', FIRST), 'password belongs to the record beside it'],
		['one for another kind of record', { ...plain('post', FIRST), subject: 'post' }, 'subject'],
		['text that is no JSON', { subject: 'Account/post', box: `plain.${MARKER}` }, 'password'],
		['the text alone', MARKER, 'password']
	])('%s, and no text has the value', (_, password, says) =>
		run(
			Effect.gen(function* () {
				const accounts = yield* openAccounts();
				const { ada } = accounts;
				yield* refusedBy(create(ada, 'post', { password }), says);
				expect(yield* stateOf(accounts, 'post')).toBeUndefined();
				yield* create(ada, 'post');
				yield* refusedBy(change(ada, 'post', 1, { password }), says);
				yield* refusedBy(ada.SetPassword({ id: 'post', password } as never), says);
				expect(yield* stateOf(accounts, 'post')).toMatchObject({ revision: 1 });
				expect(accounts.heard.join('\n')).not.toContain(MARKER);
				expect(accounts.spans().join('\n')).not.toContain(MARKER);
			})
		)
	);

	test('a password of another record, from code on the server too', () =>
		run(
			Effect.gen(function* () {
				const accounts = yield* openAccounts();
				const { ada, here, AccountRecord } = accounts;
				yield* create(ada, 'post');
				yield* create(ada, 'bank');
				const password = (yield* stateOf(accounts, 'bank'))?.password;
				const sending = decisionOn(AccountRecord, AccountRecord.Update);
				const { asOf } = accounts;
				const sent = here(
					Effect.flatMap(
						sending as never as Effect.Effect<{
							readonly send: (command: object) => Effect.Effect<unknown, unknown>;
						}>,
						(update) =>
							update.send(
								new (AccountRecord.Update as never as new (input: object) => object)({
									id: 'post',
									revision: 1,
									changes: { password }
								})
							)
					)
				);
				const answer = yield* Effect.result(asOf('ada', sent));
				expect(Result.isFailure(answer) && answer.failure).toMatchObject({
					_tag: 'RecordUnfit',
					problems: [{ fields: ['password'], text: expect.stringContaining('another record') }]
				});
			})
		));
});

test('a change that meets another one names the password and gives no box', () =>
	run(
		Effect.gen(function* () {
			const { ada } = yield* openAccounts();
			yield* create(ada, 'post');
			yield* change(ada, 'post', 1, { password: plain('post', SECOND), name: 'Letters' });
			const met = yield* Effect.result(
				change(ada, 'post', 1, { password: plain('post', FIRST), name: 'Parcels' })
			);
			expect(Result.isFailure(met) && met.failure).toMatchObject({
				_tag: 'ChangedMeanwhile',
				changes: expect.arrayContaining([{ field: 'password', by: 'Ada', revision: 2 }])
			});
			expect(JSON.stringify(met)).toContain('Letters');
			expect(JSON.stringify(met)).not.toContain('"password":');
		})
	));

test('a person from whom the field is hidden gets no mark and cannot set it', () =>
	run(
		Effect.gen(function* () {
			const { ada, as } = yield* openAccounts();
			const { commits } = yield* create(ada, 'post', { recovery: plain('post', FIRST) });
			const max = yield* as('max');
			const found = yield* detailsOf(max, 'post', commits);
			expect(found?.withheld).toContain('recovery');
			expect(found?.record).not.toHaveProperty('recovery');
			const sent = yield* Effect.result(
				change(max, 'post', 1, { recovery: plain('post', SECOND) })
			);
			expect(Result.isFailure(sent) && sent.failure).toMatchObject({ _tag: 'FieldClosed' });
		})
	));

test('a script brings a password that lies sealed, and a row that does not fit is told without it', () =>
	run(
		Effect.gen(function* () {
			const database = yield* databaseForgettingRuns(openAccounts as never)(postgres);
			const accounts = (yield* database.serve()) as unknown as OpenAccounts;
			const { ada, here, AccountRecord } = accounts;
			const row = (id: string, password: string | null) => ({
				id,
				name: `Mail ${id}`,
				password,
				createdAt: 1_000
			});
			const bring = (rows: ReadonlyArray<ReturnType<typeof row>>, commandId = 'move') =>
				here(AccountRecord.bring(rows, { commandId }));
			const box = { subject: 'Account/box', box: `plain."${MARKER}"` } as never;
			const moved = yield* bring([
				row('post', FIRST),
				row('bank', null),
				row('short', 'Quag'),
				row('box', box),
				row('broken', `${MARKER}-unreadable`),
				row('post', SECOND)
			]);
			expect(moved).toMatchObject({
				brought: 2,
				left: [
					{ id: 'short', problems: [{ fields: ['password'] }] },
					{ id: 'box', problems: [{ fields: ['password'] }] },
					{ id: 'broken', problems: [{ text: 'A check of the schema broke' }] }
				],
				differs: [{ id: 'post', fields: ['password'] }]
			});
			expect(JSON.stringify(moved)).not.toContain('Quag');
			expect((yield* boxPartsOf(accounts, 'post'))[0]).toBe('v1');
			const { commits } = yield* create(ada, 'late');
			const found = yield* detailsOf(ada, 'post', commits);
			expect(JSON.stringify(found)).toContain('Mail post');
			expect(JSON.stringify(found)).not.toContain(MARKER);
			expect(yield* database.placesOf(MARKER)).toEqual([]);
			expect(accounts.heard.join('\n')).not.toContain(MARKER);
			const again = yield* bring([row('post', FIRST), row('bank', SECOND)], 'again');
			expect(again).toMatchObject({
				brought: 0,
				differs: [{ id: 'bank', fields: ['password'] }]
			});
		})
	));

const MARKED = 'sealed.D+mR/QQRtkJ1jbzQ';

test('a text that looks like a mark becomes no password on any way in', () =>
	run(
		Effect.gen(function* () {
			const database = yield* databaseForgettingRuns(openAccounts as never)(postgres);
			const accounts = (yield* database.serve()) as unknown as OpenAccounts;
			const { ada, here, AccountRecord } = accounts;
			yield* create(ada, 'post');
			const marked = { password: plain('post', MARKED) };
			for (const sent of [
				create(ada, 'bank', { password: plain('bank', MARKED) }),
				change(ada, 'post', 1, marked),
				ada.SetPassword({ id: 'post', ...marked } as never)
			]) {
				const told = textOf(yield* Effect.exit(sent as Effect.Effect<unknown, unknown>));
				expect(told).toContain('password holds a value that its schema refuses');
				expect(told).not.toContain(MARKED);
			}
			const brought = yield* here(
				AccountRecord.bring([{ id: 'move', name: 'Mail', password: MARKED, createdAt: 1 }], {
					commandId: 'move'
				} as never)
			);
			expect(brought).toMatchObject({
				brought: 0,
				left: [{ problems: [{ fields: ['password'] }] }]
			});

			const id = 'import-marks';
			const row = (id: string, line: number, text: string) => ({
				line,
				id,
				revision: null,
				met: [],
				values: { name: `Mail ${id}`, password: plain(id, text) },
				cells: [`Mail ${id}`, ''],
				reason: null
			});
			const input = {
				id,
				file: 'a.csv',
				columns: ['Name'],
				rows: 4,
				parts: 1,
				existing: 'leaveOut'
			};
			yield* ada.AccountImport(input as never);
			const rows = [
				row('one', 1, MARKED),
				row('two', 2, 'short'),
				row('broken', 3, `${MARKER}-unreadable`),
				row('three', 4, SECOND)
			];
			yield* ada.PilasterImportRows({ id, part: 0, rows } as never);
			const left = yield* eventually(
				ada.PilasterImportLeft({ id, after: null } as never),
				(found) => found.rows.length > 2
			);
			expect(left.rows).toMatchObject([
				{ line: 1, reason: 'Password: Enter a valid password.' },
				{ line: 2, reason: 'Password: Enter a valid password.' },
				{ line: 3, reason: 'Password: Enter a valid password.' }
			]);
			const read = (id: string) =>
				Effect.map(ada.AccountSecret({ id, field: 'password' }), (text) => Redacted.value(text!));
			expect(yield* read('post')).toBe(FIRST);
			expect(yield* read('three')).toBe(SECOND);
			expect(accounts.heard.join('\n')).not.toMatch(new RegExp(`${MARKER}|sealed`));
		})
	));

interface Sent {
	readonly id: string;
	readonly revision?: number;
	readonly name?: unknown;
	readonly password: unknown;
}
const UNFIT = 'Password: Enter a valid password.';

const rowsOf = (sent: readonly Sent[]) =>
	sent.map(({ id, revision = null, name = `Mail ${id}`, password }, at) => ({
		line: at + 2,
		id,
		revision,
		met: [],
		values: { name, password },
		cells: [''],
		reason: null
	}));
const reasonsOfCheck = (client: Client, sent: readonly Sent[]) =>
	Effect.map(
		client.PilasterImportCheck({
			of: 'Accounts',
			rows: rowsOf(sent).map(({ line, id, values }) => ({
				line,
				id,
				values,
				own: `own-${id}`,
				names: {},
				unread: []
			}))
		} as never),
		(rows) => rows.map(({ reason }) => reason)
	);
const startImport = (client: Client, id: string, rows: number, parts = 1) =>
	client.AccountImport({
		id,
		file: 'mail.csv',
		columns: ['Name'],
		rows,
		parts,
		existing: 'change'
	} as never);
const giveRows = (client: Client, id: string, part: number, sent: readonly Sent[]) =>
	client.PilasterImportRows({ id, part, rows: rowsOf(sent) } as never);
const reasonsOfImport = Effect.fn(function* (client: Client, id: string, sent: readonly Sent[]) {
	yield* startImport(client, id, sent.length);
	yield* giveRows(client, id, 0, sent);
	yield* hasEnded(client, id);
	const { rows } = yield* client.PilasterImportLeft({ id, after: null } as never);
	const reasons = new Map(rows.map(({ line, reason }) => [line, reason]));
	return sent.map((_, at) => reasons.get(at + 2) ?? null);
});
const hasEnded = (client: Client, id: string) =>
	eventually(client.PilasterRunAnswer({ id } as never), ({ stands }) => stands._tag === 'Ended');
const passwordOf = (client: Client, id: string) =>
	Effect.map(client.AccountSecret({ id, field: 'password' }), (text) => Redacted.value(text!));

test('the check of an import says of each password what the import says', () =>
	run(
		Effect.gen(function* () {
			const { ada, heard } = yield* openAccounts();
			const given = [
				['good', plain('good', FIRST), null],
				['none', null, null],
				['short', plain('short', 'Quag'), UNFIT],
				['broken', plain('broken', `${MARKER}-unreadable`), UNFIT],
				['marked', plain('marked', MARKED), UNFIT],
				['bare', SECOND, UNFIT],
				['loose', { subject: 'Account/loose', box: SECOND }, UNFIT],
				[
					'foreign',
					plain('good', SECOND),
					'Password: This value was sealed for another record. Type it here again.'
				]
			] as const;
			const sent = given.map(([id, password]) => ({ id, password }));
			const reasons = given.map(([, , reason]) => reason);
			expect(yield* reasonsOfCheck(ada, sent)).toEqual(reasons);
			expect(yield* reasonsOfImport(ada, 'import-same', sent)).toEqual(reasons);
			expect(heard.join('\n')).not.toMatch(new RegExp(`${MARKER}|sealed`));
		})
	));

test('an import and its check refuse each sealed password with the same words', () =>
	run(
		Effect.gen(function* () {
			const accounts = yield* openAccounts();
			const { ada } = accounts;
			yield* create(ada, 'bank', { recovery: plain('bank', 'Quag') });
			yield* create(ada, 'post', { recovery: plain('post', SECOND) });
			const max = yield* accounts.as('max');
			const [bank, post] = [yield* stateOf(accounts, 'bank'), yield* stateOf(accounts, 'post')];
			const sent = [
				{ id: 'fits', password: bank?.password },
				{ id: 'short', password: bank?.recovery },
				{ id: 'more', password: { ...bank?.recovery, more: true } },
				{ id: 'made-up', password: { subject: 'Account/made-up', box: 'v1.a.b' } },
				{ id: 'post', revision: 1, password: post?.recovery },
				{ id: 'bank', revision: 1, password: bank?.password },
				{ id: 'good', password: plain('good', SECOND) }
			];
			const reasons = [...Array<string>(6).fill(UNFIT), null];
			expect(yield* reasonsOfCheck(max, sent)).toEqual(reasons);
			expect(yield* reasonsOfImport(max, 'import-sealed', sent)).toEqual(reasons);
			expect(yield* passwordOf(max, 'post')).toBe(FIRST);
			expect(yield* passwordOf(max, 'good')).toBe(SECOND);
		})
	));

test('a sealed password in the column of the name leaves the name as it was', () =>
	run(
		Effect.gen(function* () {
			const accounts = yield* openAccounts();
			const { ada } = accounts;
			yield* create(ada, 'post');
			const before = yield* stateOf(accounts, 'post');
			const sent = [{ id: 'post', revision: 1, name: before?.password, password: null }];
			const reasons = ['Name: Enter a valid name.'];
			expect(yield* reasonsOfCheck(ada, sent)).toEqual(reasons);
			expect(yield* reasonsOfImport(ada, 'import-name', sent)).toEqual(reasons);
			expect(yield* stateOf(accounts, 'post')).toEqual(before);
		})
	));

test('an import that one server began with a password ends on the next server', () =>
	run(
		Effect.gen(function* () {
			const { database, placesOf } = yield* openPlaces(postgres);
			const keys = yield* openPlaces(postgres);
			const root = { name: '2027', key: Redacted.make('the root key of these tests') };
			const serve = Effect.fnUntraced(function* (later: Duration.Input) {
				const { clock, jump } = yield* makeTime;
				yield* jump(later);
				const server = yield* Scope.make();
				yield* Effect.addFinalizer(() => Scope.close(server, Exit.void));
				const { ada } = yield* openAccounts({
					clock,
					vault: layerSecrets({ root, client: keys.database }),
					store: tablesIn(database),
					host: durableProcessWith({ isOff: () => false }).pipe(
						Layer.provide(database),
						Layer.orDie
					)
				}).pipe(Scope.provide(server));
				return { ada, stop: Scope.close(server, Exit.void) };
			});
			const id = 'import-later';
			const first = yield* serve(0);
			yield* startImport(first.ada, id, 2, 2);
			yield* giveRows(first.ada, id, 0, [{ id: 'one', password: plain('one', FIRST) }]);
			yield* first.stop;
			expect(yield* placesOf('Account/one')).not.toEqual([]);
			expect(yield* placesOf(FIRST)).toEqual([]);
			const { ada } = yield* serve('70 seconds');
			yield* giveRows(ada, id, 1, [{ id: 'two', password: plain('two', SECOND) }]);
			yield* hasEnded(ada, id);
			expect(yield* passwordOf(ada, 'one')).toBe(FIRST);
			expect(yield* passwordOf(ada, 'two')).toBe(SECOND);
		})
	));

test('a file that a script sends with a password leaves its text nowhere', () =>
	run(
		Effect.gen(function* () {
			const database = yield* databaseForgettingRuns(openAccounts as never)(postgres);
			const accounts = (yield* database.serve()) as unknown as OpenAccounts;
			const { ada, heard } = accounts;
			const id = 'import-mail';
			const loose = { subject: 'Account/four', box: MARKER };
			const row = (id: string, line: number, password: unknown) => ({
				line,
				id,
				revision: null,
				met: [],
				values: { name: `Mail ${id}`, password },
				cells: [`Mail ${id}`, typeof password === 'string' ? password : ''],
				reason: null
			});
			const give = (part: number, rows: readonly object[]) =>
				ada.PilasterImportRows({ id, part, rows } as never);
			yield* ada.AccountImport({
				id,
				file: 'mail.csv',
				columns: ['Name', 'Password'],
				rows: 4,
				parts: 2,
				existing: 'leaveOut'
			} as never);
			yield* give(0, [
				row('one', 1, FIRST),
				row('two', 2, plain('two', SECOND)),
				row('four', 4, loose)
			]);
			yield* eventually(database.placesOf('Mail two'), (places) =>
				places.some((place) => place.includes('run_lines'))
			);
			expect(yield* database.placesOf(MARKER)).toEqual([]);
			yield* give(1, [row('three', 3, null)]);
			const left = yield* eventually(
				ada.PilasterImportLeft({ id, after: null } as never) as Effect.Effect<unknown>,
				(found) => JSON.stringify(found).includes('valid password')
			);
			expect(yield* database.placesOf(MARKER)).toEqual([]);
			expect(left).toMatchObject({
				rows: [
					{ line: 1, reason: 'Password: Enter a valid password.' },
					{ line: 4, reason: 'Password: Enter a valid password.' }
				]
			});
			expect(JSON.stringify([left, heard])).not.toContain(MARKER);
			const shown = ada.AccountSecret({ id: 'two', field: 'password' });
			expect(Redacted.value((yield* eventually(shown, Boolean)) ?? Redacted.make(''))).toBe(SECOND);
		})
	));

describe('a secret that is in use only for some values of another field', () => {
	const needed = {
		_tag: 'RecordUnfit',
		problems: [{ fields: ['doorCode'], text: 'Enter a door code.' }]
	};
	const code = (value: string) => ({ doorCode: plain('post', value) });
	const refusal = (sent: Effect.Effect<unknown, unknown>) =>
		Effect.map(Effect.flip(sent), (failure) => JSON.parse(JSON.stringify(failure)) as unknown);

	test('is refused at its field while it is needed and empty', () =>
		run(
			Effect.gen(function* () {
				const accounts = yield* openAccounts();
				const { ada, here, AccountRecord } = accounts;
				expect(yield* refusal(create(ada, 'post', { door: 'code' }))).toEqual(needed);
				yield* create(ada, 'post');
				expect(yield* refusal(change(ada, 'post', 1, { door: 'code' }))).toEqual(needed);
				yield* change(ada, 'post', 1, { door: 'code', ...code(FIRST) });
				expect(yield* refusal(change(ada, 'post', 2, { doorCode: null }))).toEqual(needed);
				const blank = textOf(yield* Effect.exit(change(ada, 'post', 2, code('  '))));
				expect(blank).toContain('doorCode holds a value that its schema refuses');
				const row = { name: 'Mail', password: null, door: 'code', createdAt: 1_000 } as const;
				const { left } = yield* here(
					AccountRecord.bring(
						[
							{ id: 'none', ...row },
							{ id: 'blank', ...row, doorCode: '  ' }
						],
						{ commandId: 'move' }
					)
				);
				expect(left).toMatchObject([
					{ id: 'none', problems: needed.problems },
					{ id: 'blank', problems: [{ fields: ['doorCode'] }] }
				]);
				expect(yield* stateOf(accounts, 'post')).toMatchObject({ revision: 2 });
			})
		));

	test('is refused while it is out of use, and the answer has no part of it', () =>
		run(
			Effect.gen(function* () {
				const { ada } = yield* openAccounts();
				const told = JSON.stringify(yield* refusal(create(ada, 'post', code(FIRST))));
				expect(told).toContain(
					'"fields":["doorCode"],"text":"Leave this empty. It is only used while Door is Code."'
				);
				expect(told).not.toContain(MARKER);
				expect(told).not.toContain('v1.');
			})
		));

	test('is emptied when it goes out of use, and each other secret of the record still opens', () =>
		run(
			Effect.gen(function* () {
				const accounts = yield* openAccounts();
				const { ada } = accounts;
				yield* create(ada, 'post', { door: 'code', ...code(SECOND) });
				const freed = yield* change(ada, 'post', 1, { door: 'key' });
				expect(freed.reply).toEqual({
					record: { id: 'post', revision: 2 },
					changed: ['door', 'doorCode']
				});
				expect(yield* stateOf(accounts, 'post')).toMatchObject({ doorCode: null });
				const found = yield* detailsOf(ada, 'post', freed.commits);
				expect(found?.record.doorCode).toBeNull();
				expect(found?.history[0]?.changes.map(({ field }) => field)).toEqual(['door', 'doorCode']);
				expect(yield* show(ada, 'post', 'doorCode')).toBeNull();
				expect(yield* show(ada, 'post')).toBe(FIRST);
				yield* change(ada, 'post', 2, { door: 'code', ...code(FIRST) });
				expect(yield* show(ada, 'post', 'doorCode')).toBe(FIRST);
			})
		));

	test('stays out of what an import says when the row changes another field', () =>
		run(
			Effect.gen(function* () {
				const { ada } = yield* openAccounts();
				yield* create(ada, 'post', { door: 'code', ...code(FIRST) });
				const row = { line: 1, id: 'post', own: 'own-1', names: {}, unread: [] };
				const checked = yield* eventually(
					ada.PilasterImportCheck({
						of: 'Accounts',
						rows: [{ ...row, values: { name: 'Mail again' } }]
					} as never),
					(found) =>
						(found as ReadonlyArray<{ readonly met: readonly string[] }>)[0]?.met.length === 1
				);
				expect(checked).toMatchObject([
					{ values: { name: 'Mail again' }, followed: {}, refusals: [], reason: null }
				]);
				expect(JSON.stringify(checked)).not.toMatch(/sealed\.|v1\.|doorCode/);
			})
		));

	test('is asked about when somebody else set it meanwhile, without its mark', () =>
		run(
			Effect.gen(function* () {
				const { ada } = yield* openAccounts();
				yield* create(ada, 'post', { door: 'code', ...code(FIRST) });
				yield* change(ada, 'post', 1, code(SECOND));
				const met = yield* refusal(change(ada, 'post', 1, { door: 'key' }));
				expect(met).toMatchObject({
					_tag: 'ChangedMeanwhile',
					changes: [{ field: 'doorCode', by: 'Ada', revision: 2 }]
				});
				expect(JSON.stringify(met)).not.toMatch(/sealed\.|v1\.|"doorCode":/);
			})
		));
});

test('nobody is offered the passwords in use', () =>
	run(
		Effect.gen(function* () {
			const { ada } = yield* openAccounts();
			yield* create(ada, 'post');
			const asked = yield* Effect.result(ada.AccountChoices({ field: 'password', search: 'v' }));
			expect(Result.isFailure(asked) && asked.failure).toMatchObject({ _tag: 'FieldUnseen' });
		})
	));

test('what a person types in the form of the panel arrives sealed', () =>
	run(
		Effect.gen(function* () {
			const accounts = yield* openAccounts();
			const { ada, Accounts } = accounts;
			const { commits } = yield* create(ada, 'post');
			const [, before] = yield* boxPartsOf(accounts, 'post');
			const found = yield* detailsOf(ada, 'post', commits);
			const typed = Result.getOrThrow(
				Admin.inputOf(Accounts.update, {
					record: found?.record as never,
					typed: { password: SECOND } as never,
					newId: 'unused'
				})
			);
			yield* ada.UpdateAccount(typed as never);
			const parts = yield* boxPartsOf(accounts, 'post');
			expect(parts[0]).toBe('v1');
			expect(parts[1]).not.toBe(before);
			const made = Result.getOrThrow(
				Admin.inputOf(Accounts.create, {
					record: undefined as never,
					typed: { name: 'Shop', password: FIRST } as never,
					newId: 'shop'
				})
			);
			yield* ada.CreateAccount(made as never);
			expect((yield* boxPartsOf(accounts, 'shop'))[0]).toBe('v1');
		})
	));

const show = (client: Client, id: string, field = 'password') =>
	Effect.map(client.AccountSecret({ id, field } as never), (text) => text && Redacted.value(text));
const historyOf = (client: Client, id: string) =>
	Effect.map(client.AccountDetails({ id }), (found) => found?.history ?? []);
const afterReadings = (client: Client, id: string, count: number) =>
	eventually(
		historyOf(client, id),
		(history) => history.filter(({ shown }) => shown !== undefined).length === count
	);

describe('who may read a secret', () => {
	test('a person with the right does, and the history names them and the field', () =>
		run(
			Effect.gen(function* () {
				const { ada, as } = yield* openAccounts();
				yield* create(ada, 'post', { recovery: plain('post', SECOND) });
				expect(yield* show(ada, 'post')).toBe(FIRST);
				expect(yield* show(ada, 'post', 'recovery')).toBe(SECOND);
				const [recovery, password, created, ...others] = yield* afterReadings(ada, 'post', 2);
				expect(others).toEqual([]);
				expect(password).toMatchObject({
					title: 'Secret shown',
					person: 'Ada',
					shown: 'password',
					changes: []
				});
				expect(recovery).toMatchObject({ person: 'Ada', shown: 'recovery' });
				expect(created).not.toHaveProperty('shown');

				const [hidden, seen] = yield* historyOf(yield* as('max'), 'post');
				expect([hidden?.shown, seen?.shown]).toEqual([null, 'password']);
			})
		));

	test('an empty one is told as empty and leaves no entry', () =>
		run(
			Effect.gen(function* () {
				const { ada } = yield* openAccounts();
				yield* create(ada, 'bank', { password: null });
				expect(yield* show(ada, 'bank')).toBeNull();
				yield* create(ada, 'post');
				yield* show(ada, 'post');
				yield* afterReadings(ada, 'post', 1);
				expect(yield* historyOf(ada, 'bank')).toHaveLength(1);
			})
		));

	test('nobody else does, and no entry is left', () =>
		run(
			Effect.gen(function* () {
				const accounts = yield* openAccounts();
				const { ada, as, AccountRecord, here, asOf } = accounts;
				yield* create(ada, 'post', { board: true, recovery: plain('post', SECOND) });
				const refused = Effect.fn(function* (sent: Effect.Effect<unknown, unknown>, tag: string) {
					const text = textOf(yield* Effect.exit(sent));
					expect(text).toContain(tag);
					expect(text).not.toContain(MARKER);
				});
				yield* refused(show(yield* as('bo'), 'post'), 'NotAllowed');
				yield* refused(show(yield* as('gil'), 'post'), 'NotAllowed');
				yield* refused(show(yield* as('kim'), 'post'), 'RecordMissing');
				yield* refused(show(yield* as('max'), 'post', 'recovery'), 'FieldUnseen');
				yield* refused(show(ada, 'nobody'), 'RecordMissing');
				yield* refused(show(ada, 'post', 'name'), 'Expected "password" | "recovery"');

				const { ShowSecret } = AccountRecord;
				const sent = { id: 'post', field: 'recovery' } as const;
				const client = ada as unknown as Record<
					'ShowAccountSecret',
					(input: object) => Effect.Effect<unknown, unknown>
				>;
				yield* refused(client.ShowAccountSecret(sent), 'NotAllowed');
				const showing = decisionOn(AccountRecord, ShowSecret) as unknown as Effect.Effect<{
					readonly send: (command: object) => Effect.Effect<unknown, unknown>;
				}>;
				for (const [person, tag] of [
					['kim', 'RecordMissing'],
					['max', 'FieldUnseen']
				] as const)
					yield* refused(
						asOf(
							person,
							here(Effect.flatMap(showing, ({ send }) => send(new ShowSecret(sent))))
						) as never,
						tag
					);
				expect(yield* historyOf(ada, 'post')).toHaveLength(1);
			})
		));
});

const servedWith = (at: Database, client: Layer.Layer<SqlClient, unknown>) => {
	const vault = layerSecrets({ root: { name: '2026', key: Redacted.make('made up') }, client });
	return (release: object = {}) =>
		at.serve({ vault, ...release } as never) as unknown as Effect.Effect<
			OpenAccounts & { readonly stop: Effect.Effect<void> },
			never,
			Scope.Scope
		>;
};
type Database = Effect.Success<ReturnType<ReturnType<typeof databaseForgettingRuns>>>;
const openBoth = Effect.gen(function* () {
	const database = yield* databaseForgettingRuns(openAccounts as never)(postgres);
	const keys = yield* openPlaces(postgres);
	return { database, keys, serve: servedWith(database, keys.database) };
});

test('with a store that refuses the entry, no password comes back', () =>
	run(
		Effect.gen(function* () {
			const { database, serve } = yield* openBoth;
			const { ada, heard } = yield* serve();
			yield* create(ada, 'post');
			yield* database.quiet();
			yield* database.sql`CREATE FUNCTION refuse() RETURNS trigger LANGUAGE plpgsql AS
				$$ BEGIN RAISE EXCEPTION 'the disk is full'; END $$`;
			yield* database.sql`CREATE TRIGGER full_disk BEFORE INSERT OR UPDATE ON ${database.sql(TABLE)}
				FOR EACH ROW WHEN (strpos(NEW.value, 'AccountSecretShown') > 0) EXECUTE FUNCTION refuse()`;
			const text = textOf(yield* show(ada, 'post').pipe(Effect.timeout('3 seconds'), Effect.exit));
			expect(text).not.toBe('answered');
			expect(text).not.toContain(MARKER);
			expect(heard.join('\n')).toContain('the disk is full');

			yield* database.sql`DROP TRIGGER full_disk ON ${database.sql(TABLE)}`;
			expect(
				yield* eventually(Effect.option(show(ada, 'post')), (read) => read._tag === 'Some')
			).toEqual(Option.some(FIRST));
		})
	));

test.each([
	['an active record', false],
	['an archived record', true]
])('a reading leaves %s and an open form as they are', (_, archived) =>
	run(
		Effect.gen(function* () {
			const { ada } = yield* openAccounts();
			yield* create(ada, 'post');
			let { commits } = yield* change(ada, 'post', 1, { name: 'Letters' });
			if (archived) ({ commits } = yield* ada.ArchiveAccount({ id: 'post' } as never));
			const rowOf = Effect.map(
				ada.AccountPage(LISTING, { atLeast: commits }),
				({ entries }) => entries[0]?.record
			);
			const before = yield* detailsOf(ada, 'post', commits);
			const row = yield* rowOf;
			expect(row).toMatchObject({ name: 'Letters', archived });

			yield* show(ada, 'post');
			yield* afterReadings(ada, 'post', 1);
			const after = yield* ada.AccountDetails({ id: 'post' });
			expect(after?.record).toEqual(before?.record);
			expect(yield* rowOf).toEqual(row);
			expect(after?.history.slice(1)).toEqual(before?.history);

			const counted = yield* ada.AccountChanges.watch('post').pipe(
				Stream.take(1),
				Stream.runCollect
			);
			expect(counted.map(({ state }) => state)).toEqual([after?.history.length]);

			if (archived) return;
			yield* change(ada, 'post', 2, { password: plain('post', SECOND) });
			expect(yield* show(ada, 'post')).toBe(SECOND);
		})
	)
);

test('a release before the reading opens the record, saves it, and removes its key', () =>
	run(
		Effect.gen(function* () {
			const { database, keys, serve } = yield* openBoth;
			const newer = yield* serve();
			yield* create(newer.ada, 'post');
			expect(yield* show(newer.ada, 'post')).toBe(FIRST);
			yield* afterReadings(newer.ada, 'post', 1);
			yield* database.quiet();
			yield* newer.stop;

			const older = yield* serve({ reveals: false, closed: true });
			const { ada } = older;
			expect(ada).not.toHaveProperty('AccountSecret');
			const found = yield* ada.AccountDetails({ id: 'post' });
			expect(found?.history.map(({ shown }) => shown)).toEqual(['password', undefined]);
			const box = yield* boxPartsOf(older, 'post');
			const refused = yield* Effect.exit(
				change(ada, 'post', 1, { password: plain('post', SECOND) })
			);
			expect(textOf(refused)).toContain('FieldClosed');
			yield* change(ada, 'post', 1, { name: 'Letters' });
			expect(yield* boxPartsOf(older, 'post')).toEqual(box);
			expect(yield* stateOf(older, 'post')).toMatchObject({ name: 'Letters' });

			const subjects = keys.sql<{ readonly subject: string }>`
				SELECT subject FROM vault_keys WHERE starts_with(subject, 'Account/')`;
			expect(yield* subjects).toEqual([{ subject: 'Account/post' }]);
			yield* ada.ArchiveAccount({ id: 'post' } as never);
			yield* ada.DeleteAccount({ id: 'post' } as never);
			yield* eventually(subjects, (left) => left.length === 0);
			yield* database.quiet();
		})
	));

test('no query answers a text that an earlier release left in the table', () =>
	run(
		Effect.gen(function* () {
			const { database, serve } = yield* openBoth;
			const { ada, spans, heard } = yield* serve();
			const { commits } = yield* create(ada, 'post');
			yield* ada.AccountPage(LISTING, { atLeast: commits });
			yield* database.quiet();
			yield* database.sql`UPDATE "Accounts"
				SET "row" = jsonb_set("row"::jsonb, '{password}', to_jsonb(${FIRST}::text))::json`;
			const filtered = { search: 'Mail', filters: LISTING.filters };
			const asked: Readonly<Record<string, Effect.Effect<unknown, unknown>>> = {
				page: ada.AccountPage({ ...LISTING, search: 'Mail' }),
				searched: ada.AccountPage({ ...LISTING, search: MARKER }),
				sorted: ada.AccountPage({
					...LISTING,
					sort: { by: 'password', descending: false }
				} as never),
				filtered: ada.AccountPage({ ...LISTING, filters: { password: [FIRST] } } as never),
				present: ada.AccountPage({ ...LISTING, filters: { password: [{ not: null }] } } as never),
				empty: ada.AccountCount({ search: '', filters: { password: [null] }, except: [] } as never),
				count: ada.AccountCount({ ...filtered, except: [] } as never),
				tally: ada.AccountTally({ ...filtered, by: 'name' } as never),
				tallied: ada.AccountTally({ ...filtered, by: 'password' } as never),
				lastPage: ada.AccountLastPage({ ...filtered, sort: LISTING.sort, take: 25 } as never),
				details: ada.AccountDetails({ id: 'post', past: 1 }),
				actions: ada.AccountActions({}),
				choices: ada.AccountChoices({ field: 'password', search: MARKER }),
				export: ada.AccountExport({
					...filtered,
					sort: LISTING.sort,
					after: null,
					fields: ['name']
				} as never),
				exported: ada.AccountExport({
					...filtered,
					sort: LISTING.sort,
					after: null,
					fields: ['password']
				} as never),
				found: ada.PilasterSearch({ term: 'Mail', only: null }),
				foundInside: ada.PilasterSearch({ term: MARKER, only: null }),
				pulse: ada.PilasterPulse({ desk: null } as never)
			};
			const told = yield* Effect.all(
				Object.entries(asked).map(([name, query]) =>
					Effect.map(Effect.exit(query), (exit) => [name, exit] as const)
				)
			);
			expect(told.filter(([, exit]) => Exit.isFailure(exit)).map(([name]) => name)).toEqual([
				'sorted',
				'filtered',
				'present',
				'empty',
				'tallied',
				'choices',
				'exported'
			]);
			const answered = JSON.stringify(
				told.map(([name, exit]) => [name, Exit.isSuccess(exit) ? exit.value : textOf(exit)])
			);
			expect(answered).toContain('Mail post');
			expect(answered.replaceAll(`"password":[${JSON.stringify(FIRST)}]`, '')).not.toContain(
				MARKER
			);
			const { entries } = yield* ada.AccountPage(LISTING);
			expect(entries.map(({ record }) => record.password)).toEqual(['']);
			expect(heard.join('\n')).not.toContain(MARKER);
			const said = spans().filter(
				(span) => span.includes(MARKER) && !span.startsWith('["postgres"')
			);
			expect(said).toEqual([]);
		})
	));

test('a text that nobody sealed reaches nobody', () => {
	const fields = { password: Schema.NullOr(Admin.Secret(Schema.String)) };
	const marked = markedBy(fields);
	for (const odd of [FIRST, { box: FIRST }, { subject: 'Account/post' }, [FIRST], 7])
		expect(marked({ id: 'post', password: odd })).toEqual({ id: 'post', password: '' });
	expect(marked({ id: 'post', password: null })).toEqual({ id: 'post', password: null });
});
