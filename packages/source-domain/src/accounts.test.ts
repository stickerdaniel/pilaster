import { execFile } from 'node:child_process';
import { cp, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';
import * as Fiber from 'effect/Fiber';
import * as HttpRouter from 'effect/http/HttpRouter';
import * as Layer from 'effect/Layer';
import * as Redacted from 'effect/Redacted';
import { SqlClient } from 'effect/sql/SqlClient';
import { afterEach, expect, test, vi } from 'vitest';
import { startPostgres } from './testing/postgres.ts';

const ROOT = join(import.meta.dirname, '../../..');
const ROUNDS = 5;
const TRIES = 16;

interface Shop {
	readonly OpenSession: Layer.Layer<never, never, HttpRouter.HttpRouter>;
	readonly sessions: { readonly personOf: (token: string) => Effect.Effect<string | undefined> };
	readonly accounts: { readonly find: (id: string) => Effect.Effect<object | undefined> };
}

afterEach(() => {
	vi.unstubAllEnvs();
});

const copyShop = (files: readonly string[]) =>
	Effect.acquireRelease(
		Effect.promise(async () => {
			const folder = await mkdtemp(join(tmpdir(), 'accounts-'));
			await cp(join(ROOT, 'examples/shop/src'), join(folder, 'src'), { recursive: true });
			await writeFile(join(folder, 'package.json'), '{ "type": "module" }');
			await symlink(
				join(import.meta.dirname, '../node_modules'),
				join(folder, 'node_modules'),
				'dir'
			);
			const page = await readFile(join(ROOT, 'docs/storage.md'), 'utf8');
			const blocks = new Map(
				[...page.matchAll(/^```ts (\S+)\n(.*?)^```$/gms)].map(([, file, code = '']) => [file, code])
			);
			for (const file of files)
				await writeFile(join(folder, 'src', file), blocks.get(file) ?? `no ${file} on the page`);
			return folder;
		}),
		(folder) => Effect.promise(() => rm(folder, { recursive: true, force: true }))
	);

const openShop = Effect.fn(function* (folder: string) {
	const files = ['sign-in.ts', 'session-store.ts', 'accounts.ts'];
	const shop: Shop = Object.assign(
		{},
		...(yield* Effect.promise(() =>
			Promise.all(files.map((file) => import(join(folder, 'src', file))))
		))
	);
	const { handler } = yield* Effect.acquireRelease(
		Effect.sync(() => HttpRouter.toWebHandler(shop.OpenSession)),
		({ dispose }) => Effect.promise(dispose)
	);
	const signIn = (email: string, password: string, signal?: AbortSignal) =>
		Effect.promise(async () => {
			const answer = await handler(
				new Request('http://127.0.0.1/api/sign-in', {
					method: 'POST',
					headers: { 'content-type': 'application/json' },
					body: JSON.stringify({ email, password }),
					...(signal && { signal })
				})
			);
			return { status: answer.status, body: await answer.text() };
		});
	return { ...shop, signIn };
});

type Opened = Effect.Success<ReturnType<typeof openShop>>;

const checkRefusals = Effect.fn(function* ({ signIn }: Opened, email: string) {
	const quickest = { wrong: Infinity, unknown: Infinity };
	for (let round = 0; round < ROUNDS; round += 1)
		for (const [kind, asked] of [
			['wrong', email],
			['unknown', 'nobody@example.com']
		] as const) {
			const begun = performance.now();
			expect(yield* signIn(asked, 'babbage')).toEqual({ status: 401, body: '' });
			quickest[kind] = Math.min(quickest[kind], performance.now() - begun);
		}
	expect(quickest.unknown).toBeGreaterThan(quickest.wrong / 2);
});

test('the example lets Ada in, and a wrong password and an unknown email get one answer after the same work', () =>
	Effect.gen(function* () {
		const shop = yield* openShop(yield* copyShop([]));
		const { status, body } = yield* shop.signIn(' ADA@example.com', 'lovelace');
		const { person, token } = JSON.parse(body);
		expect([status, person]).toEqual([200, { id: 'ada', name: 'Ada' }]);
		expect(yield* shop.sessions.personOf(token)).toBe('ada');
		yield* checkRefusals(shop, 'ada@example.com');
	}).pipe(Effect.scoped, Effect.runPromise));

test('while many people sign in at once, the server still reads a file', () =>
	Effect.gen(function* () {
		const { signIn } = yield* openShop(yield* copyShop([]));
		let answered = 0;
		const tries = yield* Effect.forkScoped(
			Effect.all(
				Array.from({ length: TRIES }, () =>
					Effect.tap(signIn('nobody@example.com', 'babbage'), () =>
						Effect.sync(() => (answered += 1))
					)
				),
				{ concurrency: 'unbounded' }
			)
		);
		yield* Effect.sleep('20 millis');
		yield* Effect.promise(() => readFile(import.meta.filename));
		expect(answered).toBeLessThan(TRIES / 4);
		yield* Fiber.join(tries);
		expect(answered).toBe(TRIES);
	}).pipe(Effect.scoped, Effect.runPromise));

test('people who leave in the middle of a sign-in make nobody wait', () =>
	Effect.gen(function* () {
		const { signIn } = yield* openShop(yield* copyShop([]));
		const timed = <A>(work: Effect.Effect<A>) =>
			Effect.map(Effect.timed(work), ([spent]) => Duration.toMillis(spent));
		const alone = yield* timed(signIn('nobody@example.com', 'babbage'));
		for (let left = 0; left < TRIES; left += 1) {
			const leaving = new AbortController();
			yield* Effect.forkScoped(signIn('nobody@example.com', 'babbage', leaving.signal));
			yield* Effect.sleep('5 millis');
			leaving.abort();
		}
		const meanwhile = yield* timed(Effect.promise(() => readFile(import.meta.filename)));
		expect(meanwhile).toBeLessThan(alone / 2);
	}).pipe(Effect.scoped, Effect.runPromise));

test('with the accounts of the page in Postgres, a person signs in until the password changes or the account goes', () =>
	Effect.gen(function* () {
		const { url, client } = yield* (yield* startPostgres).emptyDatabase;
		vi.stubEnv('CLUSTER_DATABASE_URL', Redacted.value(url));
		const folder = yield* copyShop(['accounts.ts', 'session-store.ts', 'add-account.ts']);
		const database = yield* Layer.build(client);
		const query = (text: string) =>
			Effect.provide(
				Effect.flatMap(SqlClient, (sql) => sql.unsafe<{ readonly row: string }>(text)),
				database
			);
		const add = Effect.fn(function* (...person: readonly string[]) {
			const { stdout, stderr } = yield* Effect.promise(() =>
				promisify(execFile)('node', ['src/add-account.ts', ...person], { cwd: folder })
			);
			for (const statement of stdout.split(/;$/m).filter((each) => each.trim() !== ''))
				yield* query(statement);
			const password = /^The password of \S+ is (\S+)$/m.exec(stderr)?.[1] ?? '';
			expect(password.length).toBeGreaterThan(15);
			expect(stdout).not.toContain(password);
			return password;
		});
		const shop = yield* openShop(folder);
		const grace = { id: 'grace', name: "Grace O'Hopper" };
		const email = 'grace@example.com';

		const secret = yield* add('ada', 'Ada', 'ada@example.com');
		const { token: other } = JSON.parse((yield* shop.signIn('ada@example.com', secret)).body);
		const first = yield* add(grace.id, grace.name, 'Grace@example.com');
		const { status, body } = yield* shop.signIn(` ${email}`, first);
		const { person, token } = JSON.parse(body);
		expect([status, person]).toEqual([200, grace]);
		expect(yield* shop.sessions.personOf(token)).toBe('grace');
		expect(yield* shop.accounts.find('grace')).toEqual(grace);
		yield* checkRefusals(shop, email);

		const second = yield* add(grace.id, grace.name, email);
		expect((yield* shop.signIn(email, first)).status).toBe(401);
		expect((yield* shop.signIn(email, second)).status).toBe(200);

		expect(yield* shop.sessions.personOf(token)).toBe('grace');
		const page = yield* Effect.promise(() => readFile(join(ROOT, 'docs/storage.md'), 'utf8'));
		yield* query(/^DELETE FROM effect_persistence\n.*?;$/ms.exec(page)?.[0] ?? 'no statement');
		expect(yield* shop.sessions.personOf(token)).toBeUndefined();
		expect(yield* shop.sessions.personOf(other)).toBe('ada');

		yield* query(`DELETE FROM accounts WHERE id = 'grace'`);
		expect(yield* shop.accounts.find('grace')).toBeUndefined();
		expect((yield* shop.signIn(email, second)).status).toBe(401);
	}).pipe(Effect.scoped, Effect.runPromise));
