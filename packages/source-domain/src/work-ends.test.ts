import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { PgClient } from '@effect/sql-pg';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Layer from 'effect/Layer';
import * as Redacted from 'effect/Redacted';
import * as Schedule from 'effect/Schedule';
import * as Scope from 'effect/Scope';
import { SqlClient } from 'effect/sql/SqlClient';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { PRODUCT_NAME } from '#repo/core/internal';
import { startPostgres } from './testing/postgres.ts';
import { temporary } from './testing/storages.ts';

const SERVER = new URL('./testing/report-server.ts', import.meta.url).pathname;
const { WAITS = '0.1 0.3 0.6', LASTS = '3', GOES_ON = '0.2', STAYS = '3' } = process.env;

const LONG = 300_000;
const AN_HOUR = '3600';

const scope = Scope.makeUnsafe();
let postgres: Effect.Success<typeof startPostgres>;
beforeAll(async () => {
	postgres = await Effect.runPromise(Effect.provideService(startPostgres, Scope.Scope, scope));
}, 120_000);
afterAll(() => Effect.runPromise(Scope.close(scope, Exit.void)));

const openedWith = Effect.fnUntraced(function* (waits: string) {
	const schema = `ends_${crypto.randomUUID().replaceAll('-', '')}`;
	const folder = yield* temporary;
	const context = yield* Layer.build(
		PgClient.layer({ url: postgres.url, startupParameters: { search_path: schema } })
	);
	const sql = yield* Effect.provide(SqlClient, context);
	yield* sql`CREATE SCHEMA ${sql(schema)}`;
	const live = new Set<ReturnType<typeof spawn>>();
	let isOver = false;
	yield* Effect.addFinalizer(() =>
		Effect.sync(() => {
			isOver = true;
			live.forEach((server) => server.kill('SIGKILL'));
		})
	);
	const start = (...args: readonly string[]) => {
		const words: string[] = [];
		const server = spawn(process.execPath, ['--no-warnings', SERVER, ...args], {
			env: {
				...process.env,
				DATABASE_URL: Redacted.value(postgres.url),
				SCHEMA: schema,
				FOLDER: folder,
				WAITS: waits,
				LASTS,
				GOES_ON
			},
			stdio: ['ignore', 'pipe', 'inherit']
		});
		live.add(server);
		server.stdout.on('data', (said) => words.push(...String(said).trim().split('\n')));
		const ended = once(server, 'exit').then(() => {
			live.delete(server);
			return Date.now();
		});
		return { server, words, ended };
	};
	const run = (id: string) =>
		sql<{ begun: number; ended: string | null; result: string | null }>`
			SELECT begun, ended::text AS ended, result FROM ${sql(`${PRODUCT_NAME}_runs`)}
			WHERE id = ${id}`.pipe(
			Effect.map(([row]) => row),
			Effect.orElseSucceed(() => undefined)
		);
	const ended = (id: string) =>
		Effect.map(
			run(id).pipe(
				Effect.repeat({
					until: (row) => (row?.ended ?? null) !== null,
					schedule: Schedule.spaced('50 millis')
				}),
				Effect.timeout('150 seconds')
			),
			(row) => ({ end: JSON.parse(row?.ended ?? 'null') as unknown, at: Date.now() })
		);
	return { start, run, ended, isOver: () => isOver };
});
const opened = openedWith(WAITS);

const supervised = (
	{ start, isOver }: Pick<Effect.Success<typeof opened>, 'start' | 'isOver'>,
	...first: readonly string[]
) => {
	const deaths: number[] = [];
	let current = start(...first);
	const watch = () =>
		void current.ended.then((at) => {
			if (isOver()) return;
			deaths.push(at);
			current = start();
			watch();
		});
	watch();
	return { deaths, now: () => current };
};

test(
	'a work that ends its own server has failed after four ends, and the server stays up',
	() =>
		Effect.gen(function* () {
			const reports = yield* opened;
			const { deaths, now } = supervised(reports, 'start', 'killer', 'kills');
			const { end } = yield* reports.ended('killer');
			expect(end).toEqual({ how: 'failed', reason: { _tag: 'Died' } });
			expect(deaths).toHaveLength(4);
			const between = deaths.slice(1).map((at, index) => (at - (deaths[index] ?? 0)) / 1000);
			console.log(`ended ${deaths.length} times, with ${between.join(', ')} s between two ends`);
			between.forEach((seconds, index) =>
				expect(seconds).toBeGreaterThan(Number(WAITS.split(' ')[index]))
			);
			yield* Effect.sleep(`${Number(STAYS)} seconds`);
			expect(deaths).toHaveLength(4);
			expect(now().words).toContain('serves');
		}).pipe(Effect.scoped, Effect.runPromise),
	LONG
);

test(
	'Stop between two attempts ends such a work before the wait is over',
	() =>
		Effect.gen(function* () {
			const { start, ended } = yield* openedWith(AN_HOUR);
			const first = start('start', 'killer', 'kills');
			yield* Effect.promise(() => first.ended);
			const second = start('stop', 'killer');
			expect((yield* ended('killer')).end).toEqual({ how: 'canceled', reason: null });
			expect(second.words).not.toContain('begun');
		}).pipe(Effect.scoped, Effect.runPromise),
	LONG
);

test(
	'Stop in the last moment of a server ends the work before another attempt',
	() =>
		Effect.gen(function* () {
			const { start, ended } = yield* openedWith('0');
			const first = start('start', 'late', 'stopped');
			yield* Effect.promise(() => first.ended);
			const second = start();
			expect((yield* ended('late')).end).toEqual({ how: 'canceled', reason: null });
			expect(second.words).not.toContain('begun');
		}).pipe(Effect.scoped, Effect.runPromise),
	LONG
);

test(
	'a server that stops in the normal way takes no attempt from the work',
	() =>
		Effect.gen(function* () {
			const { start, ended, run } = yield* opened;
			let server = start('start', 'slow', 'waits');
			for (let stop = 1; stop <= 5; stop += 1) {
				yield* Effect.repeat(
					Effect.sync(() => server.words.includes('begun')),
					{ until: (isBegun) => isBegun, schedule: Schedule.spaced('20 millis') }
				).pipe(Effect.timeout('60 seconds'));
				yield* Effect.sleep('300 millis');
				const from = Date.now();
				server.server.kill('SIGTERM');
				const at = yield* Effect.promise(() => server.ended);
				const row = yield* run('slow');
				console.log(`stop ${stop}, gone after ${at - from} ms, begun ${row?.begun}, ${row?.ended}`);
				expect(row).toMatchObject({ begun: 0, ended: null });
				server = start();
			}
			expect((yield* ended('slow')).end).toEqual({ how: 'done', reason: null });
		}).pipe(Effect.scoped, Effect.runPromise),
	LONG
);
