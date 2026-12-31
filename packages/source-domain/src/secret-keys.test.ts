import { once } from 'node:events';
import { createServer, type AddressInfo } from 'node:net';
import { inspect } from 'node:util';
import * as Domain from '@alchemy.run/domain';
import { toToolkit } from '@alchemy.run/domain/Ai';
import { SqlKeyStore } from '@alchemy.run/domain/SqlKeyStore';
import { PgClient } from '@effect/sql-pg';
import * as Config from 'effect/Config';
import * as ConfigProvider from 'effect/ConfigProvider';
import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Layer from 'effect/Layer';
import * as Logger from 'effect/Logger';
import * as Option from 'effect/Option';
import * as Redacted from 'effect/Redacted';
import * as Schema from 'effect/Schema';
import * as Scope from 'effect/Scope';
import * as Stream from 'effect/Stream';
import { SqlClient } from 'effect/sql/SqlClient';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { PRODUCT_NAME } from '#repo/core/internal';
import {
	forgetSecrets,
	layerSecrets,
	restartSecrets,
	rewrapSecrets,
	type RootKey
} from './secret-keys.ts';
import {
	Contract,
	openAccounts,
	plain,
	SignContract,
	type OpenAccounts
} from './testing/accounts.ts';
import { SecretKeys, type KeysNote } from './secret-service.ts';
import { DELETIONS_NAME } from './postgres-deletions.ts';
import { layerPostgres } from './postgres.ts';
import { databaseOf, eventually, openPlaces } from './testing/erasing.ts';
import { writingTo } from './testing/log.ts';
import { startPostgres } from './testing/postgres.ts';

const scope = Scope.makeUnsafe();
let postgres: Effect.Success<typeof startPostgres>;
beforeAll(async () => {
	postgres = await Effect.runPromise(Effect.provideService(startPostgres, Scope.Scope, scope));
}, 120_000);
afterAll(() => Effect.runPromise(Scope.close(scope, Exit.void)));

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

const root = (name: string, key = `made up for ${name}`): RootKey => ({
	name,
	key: Redacted.make(key)
});
const OLD = root('2026');
const NEW = root('2027');
const Password = Domain.Sealed(Schema.String);
const ROOT = `${PRODUCT_NAME}-root/`;

interface Box {
	readonly subject: string;
	readonly box: string;
}

const noteOf = (): KeysNote => {
	let begun = false;
	return {
		stands: () => Effect.sync(() => begun),
		write: () => Effect.sync(() => void (begun = true))
	};
};
const vaultWith = <E, R>(note: KeysNote, vault: Layer.Layer<Domain.Vault | SecretKeys, E, R>) =>
	Effect.flatMap(Layer.build(vault), (built) =>
		Effect.as(Context.get(built, SecretKeys).remembers(note), Context.get(built, Domain.Vault))
	);

const openKeys = Effect.gen(function* () {
	const { sql, database } = yield* openPlaces(postgres);
	const rows = sql<{ readonly subject: string; readonly key: string }>`
		SELECT subject, key FROM vault_keys ORDER BY subject`.pipe(Effect.orElseSucceed(() => []));
	const subjects = Effect.map(rows, (found) =>
		found.map(({ subject }) => subject).filter((subject) => !subject.startsWith(ROOT))
	);
	const note = noteOf();
	const vaultOf = (root: RootKey, former: readonly RootKey[] = []) =>
		vaultWith(note, layerSecrets({ root, former, client: database }));
	const seal = (vault: Domain.Vault['Service'], id: string, text: string) =>
		vault.seal(Password, `Account/${id}`, text);
	const opens = (vault: Domain.Vault['Service'], box: Box) =>
		Effect.map(Effect.exit(vault.open(Password, box)), (exit) =>
			Exit.isSuccess(exit) ? Option.getOrNull(exit.value) : 'closed'
		);
	return { sql, client: database, rows, subjects, vaultOf, seal, opens };
});

const create = ({ ada }: OpenAccounts, id: string, text: string | null = `first of ${id}`) =>
	ada.CreateAccount({
		id,
		name: `Mail ${id}`,
		password: text === null ? null : plain(id, text)
	} as never);
const change = ({ ada }: OpenAccounts, id: string, revision: number, changes: object) =>
	ada.UpdateAccount({ id, revision, changes } as never);
const passwordOf = ({ here, AccountRecord }: OpenAccounts, id: string) =>
	Effect.map(
		here(
			Effect.flatMap(
				AccountRecord as never as Effect.Effect<{
					readonly get: (id: string) => Effect.Effect<{
						readonly record: { readonly password: Box; readonly revision: number };
					}>;
				}>,
				(accounts) => accounts.get(id)
			)
		),
		(state) => state?.record
	);

describe('without the root key', () => {
	const key = Config.Redacted('VAULT_ROOT_KEY');
	const withKey = (vars: Readonly<Record<string, string>>) =>
		ConfigProvider.layer(ConfigProvider.fromEnv({ env: vars }));

	test.each<Readonly<Record<string, string>>>([{}, { VAULT_ROOT_KEY: ' ' }])(
		'the server starts and tells it, the other fields save, and no secret does: %j',
		(vars) =>
			run(
				Effect.gen(function* () {
					const { client, subjects } = yield* openKeys;
					const vault = layerSecrets({ root: { name: '2026', key }, client }).pipe(
						Layer.provide(withKey(vars))
					);
					const accounts = yield* openAccounts({ vault });
					const { ada, here, heard } = accounts;
					yield* create(accounts, 'post', null);
					const { commits } = yield* change(accounts, 'post', 1, { name: 'Letters' });
					const found = yield* ada.AccountDetails({ id: 'post' }, { atLeast: commits });
					expect(found).toMatchObject({
						record: { name: 'Letters', password: null },
						secrets: { closed: true }
					});

					const refused = yield* Effect.forEach(
						[
							change(accounts, 'post', 2, { password: plain('post', 'never kept') }),
							create(accounts, 'bank'),
							here(
								Effect.flatMap(Contract, ({ send }) =>
									send(new SignContract({ id: 'c1', pin: Password.plain('c1', 'never kept') }))
								)
							),
							here(
								Effect.flatMap(Contract, ({ schedule }) =>
									schedule(
										new SignContract({ id: 'c1', pin: Password.plain('c1', 'never kept') }),
										{ after: 0 }
									)
								)
							)
						],
						(sent) => Effect.exit(sent as Effect.Effect<unknown, unknown>)
					);
					expect(refused.map(({ _tag }) => _tag)).toEqual(refused.map(() => 'Failure'));
					yield* Effect.sleep('200 millis');
					expect(yield* passwordOf(accounts, 'post')).toMatchObject({
						revision: 2,
						password: null
					});
					expect(yield* passwordOf(accounts, 'bank')).toBeUndefined();
					expect(yield* here(Effect.flatMap(Contract, ({ get }) => get('c1')))).toEqual({
						pins: []
					});
					expect(yield* subjects).toEqual([]);
					expect(heard.join('\n')).toContain('the root key 2026 is not set');
					expect(JSON.stringify([refused, heard])).not.toContain('never kept');
				})
			)
	);

	test('the layer names each missing setting while it is built, and builds all the same', () =>
		run(
			Effect.gen(function* () {
				const heard: string[] = [];
				const root = { name: '2027', key: Config.Redacted('VAULT_ROOT_KEY_2027') };
				const former = [{ name: '2026', key }];
				const client = PgClient.layerConfig({ url: Config.Redacted('VAULT_DATABASE_URL') });
				yield* Layer.build(layerSecrets({ root, former, client })).pipe(
					Effect.provide([Logger.layer([writingTo(heard)]), withKey({})])
				);
				expect(heard).toHaveLength(3);
				for (const [at, setting] of [
					'VAULT_ROOT_KEY_2027',
					'VAULT_ROOT_KEY',
					'VAULT_DATABASE_URL'
				].entries())
					expect(heard[at]).toContain(`The setting ${setting} is missing`);
			})
		));

	test('an address that cannot be read stands in no log', () =>
		run(
			Effect.gen(function* () {
				const heard: string[] = [];
				const everything = Logger.make(
					({ message, cause }) => void heard.push(inspect([message, cause], { depth: Infinity }))
				);
				const vars = {
					VAULT_ROOT_KEY: 'made up',
					VAULT_DATABASE_URL: 'postgres://keys:made-up-word@[nowhere/keys'
				};
				const client = PgClient.layerConfig({ url: Config.Redacted('VAULT_DATABASE_URL') });
				yield* Effect.flatMap(
					Layer.build(layerSecrets({ root: { name: '2026', key }, client })),
					(built) =>
						Effect.exit(Context.get(built, Domain.Vault).seal(Password, 'Account/post', 'x'))
				).pipe(Effect.provide([Logger.layer([everything]), withKey(vars)]));
				expect(heard.join('\n')).toContain('Nobody can reach the root key or the database');
				expect(heard.join('\n')).not.toContain('made-up-word');
			})
		));

	test('the layer asks the database of the keys nothing while it is built', () =>
		run(
			Effect.gen(function* () {
				let met = 0;
				const server = createServer((socket) => {
					met += 1;
					socket.destroy();
				});
				yield* Effect.acquireRelease(
					Effect.promise(() => once(server.listen(0, '127.0.0.1'), 'listening')),
					() => Effect.sync(() => server.close())
				);
				const { port } = server.address() as AddressInfo;
				const vars = {
					VAULT_ROOT_KEY: 'made up',
					VAULT_DATABASE_URL: `postgres://nobody@127.0.0.1:${port}/keys`
				};
				const client = PgClient.layerConfig({ url: Config.Redacted('VAULT_DATABASE_URL') });
				const built = yield* Layer.build(
					layerSecrets({ root: { name: '2026', key }, client })
				).pipe(Effect.provide(withKey(vars)));
				yield* Effect.sleep('200 millis');
				expect(met).toBe(0);
				const vault = Context.get(built, Domain.Vault);
				yield* Effect.exit(vault.seal(Password, 'Account/post', 'x'));
				expect(met).toBeGreaterThan(0);
			})
		));

	test('a server that has the key tells that nothing is closed', () =>
		run(
			Effect.gen(function* () {
				const { client } = yield* openKeys;
				const vault = layerSecrets({ root: { name: '2026', key }, client }).pipe(
					Layer.provide(withKey({ VAULT_ROOT_KEY: 'made up' }))
				);
				const accounts = yield* openAccounts({ vault });
				const { commits } = yield* create(accounts, 'post');
				const found = yield* accounts.ada.AccountDetails({ id: 'post' }, { atLeast: commits });
				expect(found).toMatchObject({ secrets: { closed: false } });
			})
		));
});

test('a refused password makes no key', () =>
	run(
		Effect.gen(function* () {
			const { client, subjects, rows } = yield* openKeys;
			const accounts = yield* openAccounts({ vault: layerSecrets({ root: OLD, client }) });
			yield* create(accounts, 'post');
			const before = yield* rows;
			for (const password of [plain('bank', 'of another record'), plain('post', 'short')])
				expect(Exit.isFailure(yield* Effect.exit(change(accounts, 'post', 1, { password })))).toBe(
					true
				);
			expect(yield* rows).toEqual(before);
			expect(yield* subjects).toEqual(['Account/post']);
		})
	));

test('after the root key changed, the new one alone opens each password', () =>
	run(
		Effect.gen(function* () {
			const { sql, client, rows, vaultOf, opens } = yield* openKeys;
			const accounts = yield* openAccounts({ vault: layerSecrets({ root: OLD, client }) });
			yield* create(accounts, 'post');
			const first = (yield* passwordOf(accounts, 'post')).password;
			yield* change(accounts, 'post', 1, { password: plain('post', 'second of post') });
			const second = (yield* passwordOf(accounts, 'post')).password;
			yield* create(accounts, 'away');
			yield* accounts.ada.ArchiveAccount({ id: 'away' } as never);
			const away = (yield* passwordOf(accounts, 'away')).password;
			const bare = yield* Effect.map(
				Layer.build(
					Domain.VaultLive.pipe(
						Layer.provide(Domain.RootKeyWrap(OLD.key as Redacted.Redacted<string>)),
						Layer.provide(SqlKeyStore()),
						Layer.provide(client)
					)
				),
				(built) => Context.get(built, Domain.Vault)
			);
			const before = yield* bare.seal(Password, 'Customer/1', 'sealed before');

			const both = yield* vaultOf(NEW, [OLD]);
			for (const [box, text] of [
				[first, 'first of post'],
				[second, 'second of post'],
				[away, 'first of away'],
				[before, 'sealed before']
			] as const)
				expect(yield* opens(both, box)).toBe(text);
			const alone = yield* vaultOf(NEW);
			expect(yield* opens(alone, second)).toBe('closed');
			yield* both.seal(Password, 'Account/new', 'under the new key');

			yield* sql`INSERT INTO vault_keys VALUES ('Account/odd', 'lost/v1.oddrow.oddrow')`;
			const told = yield* rewrapSecrets({ root: NEW, former: [OLD], client });
			expect(told).toEqual({ moved: 3, left: 1, one: 'Account/odd' });
			for (const [box, text] of [
				[first, 'first of post'],
				[second, 'second of post'],
				[away, 'first of away'],
				[before, 'sealed before']
			] as const)
				expect(yield* opens(alone, box)).toBe(text);
			const odd = yield* Effect.exit(both.seal(Password, 'Account/odd', 'x'));
			expect(String(Exit.isFailure(odd) && odd.cause)).toContain('no root key of this server');
			expect(JSON.stringify(odd)).not.toContain('oddrow');
			expect((yield* rows).map(({ subject }) => subject)).toContain(`${ROOT}2026`);
		})
	));

test('a key that a save makes anew while the script runs stays', () =>
	run(
		Effect.gen(function* () {
			const { client, vaultOf, seal, opens } = yield* openKeys;
			const old = yield* vaultOf(OLD);
			yield* seal(old, 'post', 'before');
			yield* seal(yield* vaultOf(NEW, [OLD]), 'other', 'x');
			let made: Box | undefined;
			const meanwhile = ConfigProvider.make(() =>
				Effect.gen(function* () {
					if (!made) {
						yield* old.shred('Account/post');
						made = yield* seal(old, 'post', 'meanwhile');
					}
					return ConfigProvider.makeValue(Redacted.value(OLD.key as Redacted.Redacted<string>));
				}).pipe(Effect.orDie)
			);
			const former = [{ name: '2026', key: Config.Redacted('FORMER') }];
			const rewrap = rewrapSecrets({ root: NEW, former, client }).pipe(
				Effect.provideService(ConfigProvider.ConfigProvider, meanwhile)
			);
			expect(yield* rewrap).toEqual({ moved: 0, left: 1, one: 'Account/post' });
			expect(yield* opens(old, made as unknown as Box)).toBe('meanwhile');
			expect(yield* rewrap).toEqual({ moved: 1, left: 0, one: null });
			expect(yield* opens(yield* vaultOf(NEW), made as unknown as Box)).toBe('meanwhile');
		})
	));

test('a slip in a new root key costs a third name and no password', () =>
	run(
		Effect.gen(function* () {
			const { client, rows, vaultOf, seal, opens } = yield* openKeys;
			const of2026 = yield* seal(yield* vaultOf(OLD), 'post', 'under 2026');
			const slip = root('2027', 'made up with a slip');
			const early = { root: NEW, former: [OLD], client };
			const untouched = yield* rows;
			const refused = yield* Effect.exit(rewrapSecrets(early));
			expect(String(Exit.isFailure(refused) && refused.cause)).toContain(
				'no server has used the root key 2027 yet'
			);
			expect(yield* rows).toEqual(untouched);

			const ofSlip = yield* seal(yield* vaultOf(slip, [OLD]), 'bank', 'under the slip');
			const before = yield* rows;
			const right = yield* vaultOf(NEW, [OLD]);
			expect(Exit.isFailure(yield* Effect.exit(seal(right, 'late', 'x')))).toBe(true);
			expect(Exit.isFailure(yield* Effect.exit(rewrapSecrets(early)))).toBe(true);
			expect(yield* rows).toEqual(before);

			const third = root('2028');
			const vault = yield* vaultOf(third, [slip, OLD]);
			expect(yield* opens(vault, of2026)).toBe('under 2026');
			expect(yield* opens(vault, ofSlip)).toBe('under the slip');
			yield* seal(vault, 'late', 'under 2028');
			const told = yield* rewrapSecrets({ root: third, former: [slip, OLD], client });
			expect(told).toEqual({ moved: 2, left: 0, one: null });
			const alone = yield* vaultOf(third);
			expect(yield* opens(alone, of2026)).toBe('under 2026');
			expect(yield* opens(alone, ofSlip)).toBe('under the slip');
		})
	));

test('the keys under a lost root key go, and those under one that opens stay', () =>
	run(
		Effect.gen(function* () {
			const { client, rows, vaultOf, seal, opens } = yield* openKeys;
			const old = yield* vaultOf(OLD);
			const box = yield* seal(old, 'post', 'under 2026');
			yield* seal(yield* vaultOf(NEW, [OLD]), 'bank', 'under 2027');
			const before = yield* rows;
			const unset = { name: '2026', key: Config.Redacted('NOBODY_SET_THIS') };
			for (const former of [[OLD], [unset]]) {
				const kept = yield* Effect.exit(
					forgetSecrets('2026', { root: NEW, former, client }, { removes: 1 })
				);
				expect(Exit.isFailure(kept)).toBe(true);
				expect(yield* rows).toEqual(before);
			}
			const slip = root('2026', 'made up with a slip');
			for (const [former, removes] of [
				[[], undefined],
				[[slip], undefined],
				[[], 2]
			] as const) {
				const asked = yield* Effect.exit(
					forgetSecrets('2026', { root: NEW, former, client }, removes ? { removes } : {})
				);
				expect(String(Exit.isFailure(asked) && asked.cause)).toContain(
					'the secrets of 1 record lie under the root key 2026, and removing its keys loses them for good. To do so, call it again with { removes: 1 }'
				);
				expect(yield* rows).toEqual(before);
			}
			const typo = yield* Effect.exit(forgetSecrets('2062', { root: NEW, client }, { removes: 0 }));
			expect(String(Exit.isFailure(typo) && typo.cause)).toContain(
				'no secret lies under the root key 2062'
			);
			expect(yield* rows).toEqual(before);
			expect(yield* forgetSecrets('2026', { root: NEW, client }, { removes: 1 })).toEqual({
				removed: 1
			});
			expect((yield* rows).map(({ subject }) => subject)).toEqual([
				'Account/bank',
				ROOT,
				`${ROOT}2027`
			]);
			const now = yield* vaultOf(NEW);
			expect(yield* opens(now, box)).toBeNull();
			expect(yield* opens(now, yield* seal(now, 'post', 'typed again'))).toBe('typed again');
		})
	));

test('keys stay while their database does not answer at once', () =>
	run(
		Effect.gen(function* () {
			const { client, rows, vaultOf, seal } = yield* openKeys;
			yield* seal(yield* vaultOf(OLD), 'post', 'under 2026');
			const before = yield* rows;
			let calls = 0;
			const waking = Layer.unwrap(
				Effect.suspend(() => (calls++ === 0 ? Effect.fail('away') : Effect.succeed(client)))
			);
			const kept = yield* Effect.exit(
				forgetSecrets('2026', { root: NEW, former: [OLD], client: waking })
			);
			expect(yield* rows).toEqual(before);
			expect(String(Exit.isFailure(kept) && kept.cause)).toContain('does not answer');
		})
	));

test('servers that start at once make one table', () =>
	run(
		Effect.gen(function* () {
			const { vaultOf, seal, subjects } = yield* openKeys;
			const vaults = yield* Effect.all(Array.from({ length: 8 }, () => vaultOf(OLD)));
			yield* Effect.forEach(vaults, (vault, at) => seal(vault, `a${at}`, 'x'), {
				concurrency: 'unbounded'
			});
			expect(yield* subjects).toHaveLength(8);
		})
	));

test.each([
	['2026/7', [], 'has a name that no row can hold'],
	['2026', ['2026'], 'Two root keys have the name 2026']
])('the start refuses the name %s beside %j', (name, former, says) => {
	const client = Layer.effect(SqlClient, Effect.never);
	const setup = { root: root(name), former: former.map((each) => root(each)), client };
	expect(() => layerSecrets(setup)).toThrow(says);
});

const deleteOf = ({ ada }: OpenAccounts) =>
	Effect.andThen(
		ada.ArchiveAccount({ id: 'post' } as never),
		ada.DeleteAccount({ id: 'post' } as never)
	);
const deleted = ({ ada }: OpenAccounts) =>
	eventually(
		ada.AccountDetails({ id: 'post' }),
		(found) => found?.deletion?.state === 'finished',
		'30 seconds'
	);
const openEvents = Effect.gen(function* () {
	const database = yield* databaseOf(openAccounts as never)(postgres);
	const { sql } = database;
	const serve = (vault: ReturnType<typeof layerSecrets>) =>
		Effect.map(
			database.serve({ vault } as never),
			(served) => served as unknown as OpenAccounts & { readonly stop: Effect.Effect<void> }
		);
	const stop = (served: { readonly stop: Effect.Effect<void> }) =>
		Effect.andThen(database.quiet(), served.stop);
	const backup = Effect.gen(function* () {
		const names = yield* database.tables;
		for (const name of names) yield* sql`CREATE TABLE ${sql(`b_${name}`)} AS TABLE ${sql(name)}`;
		return (...kept: readonly string[]) =>
			Effect.gen(function* () {
				const goes = (name: string) => !name.startsWith('b_') && !kept.includes(name);
				for (const name of (yield* database.tables).filter(goes)) yield* sql`TRUNCATE ${sql(name)}`;
				for (const name of names.filter(goes))
					yield* sql`INSERT INTO ${sql(name)} OVERRIDING SYSTEM VALUE SELECT * FROM ${sql(`b_${name}`)}`;
			});
	});
	return { serve, stop, backup, database, store: layerPostgres(database.database) };
});

const serveKeys = Effect.gen(function* () {
	const keys = yield* openKeys;
	const { serve, stop, store, database } = yield* openEvents;
	const serveWith = (root: RootKey, former: readonly RootKey[] = []) =>
		serve(layerSecrets({ root, former, client: keys.client }));
	const release = (options: { readonly version?: number; readonly fillsTables?: boolean }) =>
		Effect.map(
			database.serve({
				vault: layerSecrets({ root: OLD, client: keys.client }),
				...options
			} as never),
			(served) => served as unknown as OpenAccounts
		);
	return { ...keys, serveWith, release, stop, store };
});
const closedOf = ({ ada }: OpenAccounts, id: string) =>
	Effect.map(
		eventually(ada.AccountDetails({ id }), (found) => found !== null && found !== undefined),
		(found) => found?.secrets?.closed
	);
const shown = ({ ada }: OpenAccounts, id: string) =>
	Effect.map(Effect.exit(ada.AccountSecret({ id, field: 'password' } as never)), (exit) =>
		Exit.isSuccess(exit) && exit.value ? Redacted.value(exit.value) : JSON.stringify(exit)
	);
const CLOSED = 'The server cannot open this value now';
const GONE = 'Save a new one';
const newOf = ({ ada }: OpenAccounts) =>
	Effect.map(
		ada.AccountActions({}),
		(answer) => (answer as { readonly Create?: { readonly secrets?: object } }).Create?.secrets
	);

test(
	'an emptied table begins again only after a person gives up each secret by its number',
	() =>
		run(
			Effect.gen(function* () {
				const { client, rows, serveWith, stop, store } = yield* serveKeys;
				const setup = { root: OLD, client };
				const first = yield* serveWith(OLD);
				const restart = (loses?: number) =>
					restartSecrets(first.resources, setup, loses === undefined ? {} : { loses }).pipe(
						Effect.provide(store)
					);
				const refusal = (loses?: number) => Effect.map(Effect.flip(restart(loses)), String);
				expect(yield* refusal(0)).toContain('the project has no secret yet');
				yield* create(first, 'none', null);
				yield* create(first, 'post');
				yield* create(first, 'away');
				yield* first.ada.ArchiveAccount({ id: 'away' } as never);
				expect(yield* refusal(2)).toContain('their table has keys');
				yield* stop(first);
				yield* client.pipe(
					Layer.build,
					Effect.flatMap((built) => Context.get(built, SqlClient)`TRUNCATE vault_keys`)
				);
				for (const loses of [undefined, 1, 3])
					expect(yield* refusal(loses)).toContain(
						'2 records have a secret, and beginning again without the former keys loses them for good. To do so, call it again with { loses: 2 }'
					);
				expect(yield* rows).toEqual([]);
				expect(yield* restart(2)).toEqual({ lost: 2 });

				const after = yield* serveWith(OLD);
				expect(yield* newOf(after)).toEqual({ closed: false });
				expect(yield* closedOf(after, 'post')).toBe(false);
				expect(yield* shown(after, 'post')).toContain(GONE);
				yield* change(after, 'post', 1, { password: plain('post', 'typed again') });
				expect(yield* shown(after, 'post')).toContain('typed again');
				yield* stop(after);
			})
		),
	90_000
);

const TEXT = 'made up at first';
test.each<
	readonly [string, (server: OpenAccounts) => Effect.Effect<unknown, unknown, Scope.Scope>]
>([
	['a script', (server) => create(server, 'post', TEXT)],
	[
		'an agent',
		({ SafeApi, here }) => {
			const { toolkit, layer } = toToolkit(SafeApi, {
				expose: ['CreateAccount'],
				headers: Effect.succeed({ person: 'ada' })
			});
			const input = { id: 'post', name: 'Mail', password: plain('post', TEXT) };
			return Effect.gen(function* () {
				const { handle } = yield* toolkit;
				const answers = yield* handle('SafeApi_CreateAccount_send', { input } as never);
				return yield* Stream.runCollect(answers);
			}).pipe(Effect.provide(layer), here);
		}
	],
	[
		'an import',
		({ ada }) =>
			Effect.gen(function* () {
				const values = { name: 'Mail', password: plain('post', TEXT) };
				const row = {
					line: 1,
					id: 'post',
					revision: null,
					met: [],
					values,
					cells: [],
					reason: null
				};
				yield* ada.AccountImport({
					id: 'import-move',
					file: 'mail.csv',
					columns: [],
					rows: 1,
					parts: 1,
					existing: 'leaveOut'
				} as never);
				yield* ada.PilasterImportRows({ id: 'import-move', part: 0, rows: [row] } as never);
			})
	],
	[
		'bring',
		({ AccountRecord, here }) =>
			here(
				AccountRecord.bring([{ id: 'post', name: 'Mail', password: TEXT, createdAt: 1 }] as never, {
					commandId: 'move'
				})
			)
	]
])('the first password of a new project comes by %s before anybody opens a page', (_, save) =>
	run(
		Effect.gen(function* () {
			const { rows, serveWith } = yield* serveKeys;
			const server = yield* serveWith(OLD);
			expect(yield* rows).toEqual([]);
			yield* save(server);
			const text = yield* eventually(shown(server, 'post'), (found) => found.includes(TEXT));
			expect(text).toBe(TEXT);
			expect((yield* rows).map(({ subject }) => subject)).toEqual(['Account/post', `${ROOT}2026`]);
		})
	)
);

const sign = ({ here }: OpenAccounts, id: string) =>
	here(
		Effect.flatMap(Contract, ({ send }) =>
			send(new SignContract({ id, pin: Password.plain(id, 'made up pin') }))
		)
	);

test(
	'an emptied table stays closed while the list of a newer release has no record yet',
	() =>
		run(
			Effect.gen(function* () {
				const { sql, rows, serveWith, release, stop } = yield* serveKeys;
				const first = yield* serveWith(OLD);
				yield* create(first, 'post');
				yield* stop(first);
				yield* sql`CREATE TABLE kept AS TABLE vault_keys`;
				yield* sql`TRUNCATE vault_keys`;
				const newer = yield* release({ version: 1, fillsTables: false });
				expect(yield* newOf(newer)).toEqual({ closed: true });
				yield* Effect.flip(Effect.sandbox(create(newer, 'late')));
				expect(yield* closedOf(newer, 'post')).toBe(true);
				expect(yield* rows).toEqual([]);
				yield* sql`INSERT INTO vault_keys SELECT * FROM kept`;
				expect(yield* shown(newer, 'post')).toContain('first of post');
				yield* create(newer, 'late');
				expect(yield* shown(newer, 'late')).toContain('first of late');
			})
		),
	60_000
);

test(
	'an emptied table stays closed when only an aggregate by hand has sealed values',
	() =>
		run(
			Effect.gen(function* () {
				const { sql, client, rows, release, store } = yield* serveKeys;
				const server = yield* release({});
				yield* sign(server, 'c1');
				expect((yield* rows).map(({ subject }) => subject)).toEqual(['c1', `${ROOT}2026`]);
				yield* sql`TRUNCATE vault_keys`;
				yield* Effect.flip(Effect.sandbox(sign(server, 'c2')));
				expect(yield* newOf(server)).toEqual({ closed: true });
				expect(yield* rows).toEqual([]);
				const restart = (given: { readonly loses?: number }) =>
					Effect.provide(restartSecrets(server.resources, { root: OLD, client }, given), store);
				expect(String(yield* Effect.flip(restart({})))).toContain('{ loses: 0 }');
				expect(yield* restart({ loses: 0 })).toEqual({ lost: 0 });
				yield* sign(server, 'c2');
				expect(yield* newOf(server)).toEqual({ closed: false });
			})
		),
	60_000
);

test('a server that stops before its root key stands leaves no note, and one after it adds the note', () =>
	run(
		Effect.gen(function* () {
			const { sql, client, rows, seal } = yield* openKeys;
			const note = noteOf();
			const unset = { name: '2026', key: Config.Redacted('NOBODY_SET_THIS') };
			const stopped = yield* vaultWith(note, layerSecrets({ root: unset, client }));
			yield* Effect.flip(seal(stopped, 'post', 'x'));
			expect(yield* note.stands()).toBe(false);

			const away = { ...note, write: () => Effect.die('the server stopped') };
			const early = yield* vaultWith(away, layerSecrets({ root: OLD, client }));
			expect(String(yield* Effect.flip(seal(early, 'post', 'x')))).toContain(
				'the database of the records does not answer'
			);
			expect((yield* rows).map(({ subject }) => subject)).toEqual([`${ROOT}2026`]);
			expect(yield* note.stands()).toBe(false);

			yield* seal(yield* vaultWith(note, layerSecrets({ root: OLD, client })), 'post', 'x');
			expect(yield* note.stands()).toBe(true);
			yield* sql`TRUNCATE vault_keys`;
			const after = yield* vaultWith(note, layerSecrets({ root: OLD, client }));
			expect(String(yield* Effect.flip(seal(after, 'late', 'x')))).toContain('no root key');
		})
	));

test('a vault without the tables of the records begins no table', () =>
	run(
		Effect.gen(function* () {
			const { client, rows, vaultOf, seal, opens } = yield* openKeys;
			const runner = yield* Effect.map(Layer.build(layerSecrets({ root: OLD, client })), (built) =>
				Context.get(built, Domain.Vault)
			);
			expect(String(yield* Effect.flip(seal(runner, 'post', 'x')))).toContain(
				'a server with the tables of the records has to make it'
			);
			expect(yield* rows).toEqual([]);
			yield* seal(yield* vaultOf(OLD), 'bank', 'x');
			expect(yield* opens(runner, yield* seal(runner, 'post', 'by a runner'))).toBe('by a runner');
		})
	));

test('a save goes through when another server saves the first secret in the middle of it', () =>
	run(
		Effect.gen(function* () {
			const { client, seal } = yield* openKeys;
			const note = noteOf();
			const other = yield* vaultWith(note, layerSecrets({ root: OLD, client }));
			const between = {
				...note,
				stands: () => Effect.andThen(Effect.orDie(seal(other, 'bank', 'x')), note.stands())
			};
			const slow = yield* vaultWith(between, layerSecrets({ root: OLD, client }));
			expect(yield* seal(slow, 'post', 'x')).toMatchObject({ subject: 'Account/post' });
		})
	));

test('keys without their root key begin no second one, also when no note stands', () =>
	run(
		Effect.gen(function* () {
			const { sql, client, rows, vaultOf, seal } = yield* openKeys;
			yield* seal(yield* vaultOf(OLD), 'post', 'x');
			yield* sql`DELETE FROM vault_keys WHERE starts_with(subject, ${ROOT})`;
			const unnoted = yield* vaultWith(noteOf(), layerSecrets({ root: OLD, client }));
			expect(String(yield* Effect.flip(seal(unnoted, 'late', 'x')))).toContain('no root key');
			expect((yield* rows).map(({ subject }) => subject)).toEqual(['Account/post']);
		})
	));

test('the first saves of a new project succeed at the same moment', () =>
	run(
		Effect.gen(function* () {
			const { sql, seal } = yield* openKeys;
			const client = Layer.succeed(SqlClient, sql);
			for (let round = 0; round < 40; round++) {
				yield* sql`DROP TABLE IF EXISTS vault_keys`;
				const note = noteOf();
				const vaults = yield* Effect.all(
					Array.from({ length: 8 }, () => vaultWith(note, layerSecrets({ root: OLD, client })))
				);
				yield* Effect.forEach(
					vaults,
					(vault, at) => Effect.andThen(Effect.sleep(at % 4), seal(vault, `a${at}`, 'x')),
					{ concurrency: 'unbounded' }
				);
			}
		})
	));

test(
	'a record under a root key that the server does not have is closed, and the others are open',
	() =>
		run(
			Effect.gen(function* () {
				const { serveWith, stop, sql } = yield* serveKeys;
				const first = yield* serveWith(OLD);
				yield* create(first, 'post');
				yield* create(first, 'none', null);
				yield* stop(first);
				const alone = yield* serveWith(NEW);
				expect(yield* closedOf(alone, 'post')).toBe(true);
				expect(alone.heard.join('\n')).toContain('no root key of this server opens its key');
				expect(yield* closedOf(alone, 'none')).toBe(false);
				expect(yield* newOf(alone)).toEqual({ closed: false });
				yield* change(alone, 'none', 1, { password: plain('none', 'under 2027') });
				yield* change(alone, 'post', 1, { password: null });
				expect(yield* closedOf(alone, 'post')).toBe(true);
				yield* stop(alone);
				const both = yield* serveWith(NEW, [OLD]);
				for (const id of ['post', 'none']) expect(yield* closedOf(both, id)).toBe(false);
				yield* stop(both);

				yield* sql`DELETE FROM vault_keys WHERE subject = ${`${ROOT}2027`}`;
				const partly = yield* serveWith(NEW, [OLD]);
				expect(yield* closedOf(partly, 'post')).toBe(true);
				yield* Effect.flip(Effect.sandbox(create(partly, 'late')));
				yield* stop(partly);
			})
		),
	90_000
);

test(
	'an emptied table closes each record that has a secret, and the restored table opens it',
	() =>
		run(
			Effect.gen(function* () {
				const { sql, rows, serveWith, stop } = yield* serveKeys;
				const first = yield* serveWith(OLD);
				yield* create(first, 'none', null);
				expect(yield* closedOf(first, 'none')).toBe(false);
				expect((yield* rows).map(({ subject }) => subject)).toEqual([`${ROOT}2026`]);
				yield* create(first, 'post');
				expect(yield* closedOf(first, 'post')).toBe(false);
				yield* sql`CREATE TABLE kept AS TABLE vault_keys`;
				yield* sql`TRUNCATE vault_keys`;
				expect(yield* shown(first, 'post')).toContain(CLOSED);
				yield* stop(first);

				const emptied = yield* serveWith(OLD);
				for (const id of ['post', 'none']) {
					expect(yield* closedOf(emptied, id)).toBe(true);
					const password = plain(id, 'typed meanwhile');
					yield* Effect.flip(Effect.sandbox(change(emptied, id, 1, { password })));
				}
				yield* Effect.flip(Effect.sandbox(create(emptied, 'new')));
				expect(yield* newOf(emptied)).toEqual({ closed: true });
				expect(yield* shown(emptied, 'post')).toContain(CLOSED);
				expect(emptied.heard.join('\n')).toContain('their table has no root key');
				expect(yield* rows).toEqual([]);
				yield* stop(emptied);

				yield* sql`INSERT INTO vault_keys SELECT * FROM kept`;
				const restored = yield* serveWith(OLD);
				expect(yield* closedOf(restored, 'post')).toBe(false);
				expect(yield* newOf(restored)).toEqual({ closed: false });
				expect(yield* shown(restored, 'post')).toContain('first of post');
				yield* sql`DELETE FROM vault_keys WHERE subject = 'Account/post'`;
				expect(yield* shown(restored, 'post')).toContain(GONE);
				yield* stop(restored);
			})
		),
	90_000
);

test(
	'the page of a record with a secret makes a new root key ready, and a slip in it moves nothing',
	() =>
		run(
			Effect.gen(function* () {
				const { client, rows, serveWith, stop, vaultOf, opens } = yield* serveKeys;
				const first = yield* serveWith(OLD);
				yield* create(first, 'post');
				const box = (yield* passwordOf(first, 'post')).password;
				yield* stop(first);

				const slip = root('2027', 'made up with a slip');
				const wrong = yield* serveWith(slip, [OLD]);
				expect(yield* closedOf(wrong, 'post')).toBe(false);
				yield* stop(wrong);
				const before = yield* rows;
				expect(before.map(({ subject }) => subject)).toContain(`${ROOT}2027`);
				const refused = yield* Effect.exit(rewrapSecrets({ root: NEW, former: [OLD], client }));
				expect(Exit.isFailure(refused)).toBe(true);
				expect(yield* rows).toEqual(before);

				const third = root('2028');
				const right = yield* serveWith(third, [slip, OLD]);
				expect(yield* closedOf(right, 'post')).toBe(false);
				yield* stop(right);
				const told = yield* rewrapSecrets({ root: third, former: [slip, OLD], client });
				expect(told).toEqual({ moved: 1, left: 0, one: null });
				expect(yield* opens(yield* vaultOf(third), box)).toBe('first of post');
			})
		),
	90_000
);

test(
	'after the only root key was given up, a person types each password again',
	() =>
		run(
			Effect.gen(function* () {
				const { client, serveWith, stop } = yield* serveKeys;
				const first = yield* serveWith(OLD);
				yield* create(first, 'post');
				yield* stop(first);
				yield* forgetSecrets('2026', { root: NEW, client }, { removes: 1 });
				const after = yield* serveWith(NEW);
				expect(yield* closedOf(after, 'post')).toBe(false);
				expect(yield* shown(after, 'post')).toContain(GONE);
				yield* change(after, 'post', 1, { password: plain('post', 'typed again') });
				expect(yield* shown(after, 'post')).toContain('typed again');
				yield* stop(after);
			})
		),
	90_000
);

test(
	'a record that a backup brings back keeps the password that a person types then',
	() =>
		run(
			Effect.gen(function* () {
				const { client, subjects, vaultOf, opens } = yield* openKeys;
				const { serve, stop, backup } = yield* openEvents;
				const vault = layerSecrets({ root: OLD, client });
				const first = yield* serve(vault);
				yield* create(first, 'post');
				yield* stop(first);
				const restore = yield* backup;
				const second = yield* serve(vault);
				yield* deleteOf(second);
				yield* deleted(second);
				yield* stop(second);
				expect(yield* subjects).toEqual([]);

				yield* restore(DELETIONS_NAME);
				const third = yield* serve(vault);
				yield* change(third, 'post', 1, { password: plain('post', 'typed again') });
				yield* stop(third);
				const looking = yield* serve(vault);
				yield* Effect.sleep('3 seconds');
				const { password } = yield* passwordOf(looking, 'post');
				expect(yield* opens(yield* vaultOf(OLD), password)).toBe('typed again');
			})
		),
	90_000
);

test(
	'a record that was deleted for good leaves no key, also one that a backup brings back',
	() =>
		run(
			Effect.gen(function* () {
				const { sql: keys, client, subjects, vaultOf, opens } = yield* openKeys;
				const { serve: serveWith, stop, backup } = yield* openEvents;
				const serve = serveWith(layerSecrets({ root: OLD, client }));
				const accounts = yield* serve;
				yield* create(accounts, 'post');
				yield* create(accounts, 'bank');
				const box = (yield* passwordOf(accounts, 'post')).password;
				yield* stop(accounts);
				yield* keys`CREATE TABLE keys_backup AS TABLE vault_keys`;
				const restoreEvents = yield* backup;
				const restoreKeys = keys`INSERT INTO vault_keys SELECT * FROM keys_backup
				ON CONFLICT DO NOTHING`;
				const only = (count: number) =>
					eventually(subjects, (found) => found.length === count, '30 seconds');

				const again = yield* serve;
				const opened = yield* vaultOf(OLD);
				yield* deleteOf(again);
				expect(yield* only(1)).toEqual(['Account/bank']);
				expect(yield* opens(opened, box)).toBeNull();
				yield* deleted(again);
				yield* stop(again);

				yield* restoreKeys;
				expect(yield* opens(opened, box)).toBe('first of post');
				const looking = yield* serve;
				expect(yield* only(1)).toEqual(['Account/bank']);
				yield* stop(looking);

				const away = yield* serveWith(
					layerSecrets({ root: OLD, client: Layer.effect(SqlClient, Effect.fail('away')) }) as never
				);
				yield* eventually(
					Effect.sync(() => away.heard.join('\n')),
					(said) => said.includes('The keys of deleted records of Accounts may still be there')
				);
				yield* create(away, 'plain', null);
				yield* stop(away);

				yield* restoreEvents();
				const restored = yield* serve;
				expect((yield* passwordOf(restored, 'post')).password).toEqual(box);
				expect(yield* opens(opened, box)).toBeNull();
				yield* stop(restored);

				yield* restoreKeys;
				const both = yield* serve;
				yield* Effect.sleep('2 seconds');
				expect(yield* opens(opened, (yield* passwordOf(both, 'post')).password)).toBe(
					'first of post'
				);
				yield* deleteOf(both);
				expect(yield* only(1)).toEqual(['Account/bank']);
			})
		),
	90_000
);

test('no record can take the name of a root key', () =>
	run(
		Effect.gen(function* () {
			const { rows, vaultOf, seal, opens } = yield* openKeys;
			const vault = yield* vaultOf(OLD);
			const { box, subject } = yield* seal(vault, 'post', 'first of post');
			const before = yield* rows;
			const taken = `${ROOT}2026`;
			for (const call of [
				vault.seal(Password, taken, 'x'),
				vault.open(Password, { subject: taken, box }),
				vault.shred(taken)
			])
				expect(String(yield* Effect.flip(call))).toContain('kept for the root keys');
			expect(yield* rows).toEqual(before);
			expect(yield* opens(yield* vaultOf(OLD), { subject, box })).toBe('first of post');
		})
	));
