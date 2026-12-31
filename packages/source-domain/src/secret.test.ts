import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Result from 'effect/Result';
import * as Scope from 'effect/Scope';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import * as Admin from '#repo/core/internal';
import { decisionOn } from './origin.ts';
import { openAccounts, plain, type OpenAccounts } from './testing/accounts.ts';
import { databaseOf } from './testing/erasing.ts';
import { startPostgres } from './testing/postgres.ts';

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
interface Held {
	readonly password: { readonly subject: string; readonly box: string } | null;
}
const boxPartsOf = (accounts: OpenAccounts, id: string) =>
	Effect.map(stateOf(accounts, id), (record) => record?.password?.box.split('.') ?? []);

const textOf = (exit: Exit.Exit<unknown, unknown>) =>
	Exit.isFailure(exit) ? `${String(exit.cause)} ${JSON.stringify(exit)}` : 'answered';

test('a password is sealed, and no answer, table, event, log or span holds it', () =>
	run(
		Effect.gen(function* () {
			const database = yield* databaseOf(openAccounts as never)(postgres);
			const accounts = (yield* database.serve()) as unknown as OpenAccounts;
			const { ada } = accounts;
			const made = yield* create(ada, 'post');
			const changed = yield* change(ada, 'post', 1, { password: plain('post', SECOND) });
			const own = yield* ada.SetPassword({ id: 'post', password: plain('post', FIRST) } as never);
			const atLeast = own.commits;
			const answers = yield* Effect.all([
				Effect.succeed([made, changed, own]),
				ada.AccountPage(LISTING, { atLeast }),
				ada.AccountDetails({ id: 'post', past: 1 }, { atLeast }),
				ada.AccountTally({ search: '', filters: {}, by: null }, { atLeast }),
				ada.PilasterSearch({ search: 'Mail' } as never, { atLeast }).pipe(Effect.exit)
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
			expect(spans.join('\n')).not.toContain(MARKER);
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
			expect(first).toBe((yield* boxPartsOf(accounts, 'post'))[1]);
			expect(empty).toBeNull();
			const again = yield* change(ada, 'post', 1, { password: plain('post', FIRST) });
			expect(yield* markIn('post', again.commits)).not.toEqual(first);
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
			const database = yield* databaseOf(openAccounts as never)(postgres);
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
