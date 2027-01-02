import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { promisify } from 'node:util';
import { PgClient } from '@effect/sql-pg';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Redacted from 'effect/Redacted';
import * as Schedule from 'effect/Schedule';
import * as Schema from 'effect/Schema';
import * as Tracer from 'effect/Tracer';
import { SqlClient } from 'effect/sql/SqlClient';
import { layerPostgres } from '../postgres.ts';
import { RecordStore } from '../store.ts';
import { Hosted, Nobody } from './hosted.ts';

export const tablesIn = <E, R>(client: Layer.Layer<SqlClient, E, R>) =>
	Layer.unwrap(Effect.map(Hosted, (model) => layerPostgres(client, { model })));

export const tablesAlone = <E, R>(client: Layer.Layer<SqlClient, E, R>) =>
	layerPostgres(client, { model: Nobody });

export const rowsAt = (sql: SqlClient, resource: string, version = 0) =>
	sql<{ readonly id: string; readonly row: string | null; readonly seen: string }>`
		SELECT id, "row"::text AS "row", seen::text AS seen
		FROM ${sql.literal(`"${version === 0 ? resource : `${resource}.${version}`}"`)} ORDER BY id`;

export const watchStatements = () => {
	const spans: Tracer.NativeSpan[] = [];
	const tracer = Tracer.make({
		span: (options) => {
			const span = new Tracer.NativeSpan(options);
			spans.push(span);
			return span;
		}
	});
	return {
		layer: Layer.succeed(Tracer.Tracer, tracer),
		readingOf: (table: string) =>
			spans
				.splice(0)
				.map(({ attributes }) => String(attributes.get('db.query.text')))
				.filter((text) => text.includes(`"${table}"`))
	};
};

const besideMemory = Layer.effect(
	RecordStore,
	Effect.map(RecordStore, (store) => RecordStore.of({ ...store, eventsInMemory: true }))
);

const IMAGE = 'postgres:17-alpine';
const SERVE = [
	'run',
	'--rm',
	'--interactive',
	'--publish=127.0.0.1::5432',
	'--tmpfs=/var/lib/postgresql/data',
	'--env=POSTGRES_PASSWORD',
	`--label=folder=${process.cwd()}`
];
const RUN_WHILE_STDIN_IS_OPEN =
	'docker-entrypoint.sh postgres -c fsync=off -c full_page_writes=off -c max_connections=300 & cat >/dev/null';

class PostgresMissing extends Schema.TaggedError<PostgresMissing>()('PostgresMissing', {
	reason: Schema.String
}) {
	override get message() {
		return `These tests run against a real Postgres. They start ${IMAGE} with the command docker, and that failed: ${this.reason}. Install Docker, start its daemon, and run the tests again.`;
	}
}

const missing = (cause: unknown) =>
	new PostgresMissing({ reason: (cause instanceof Error ? cause.message : String(cause)).trim() });

const pull = Effect.tryPromise({
	try: async () => {
		const docker = promisify(execFile);
		await docker('docker', ['image', 'inspect', IMAGE]).catch(() =>
			docker('docker', ['pull', '--quiet', IMAGE])
		);
	},
	catch: missing
});

const container = Effect.acquireRelease(
	Effect.sync(() => {
		const name = `store-test-${crypto.randomUUID()}`;
		const password = crypto.randomUUID();
		const server = spawn(
			'docker',
			[...SERVE, '--name', name, IMAGE, 'sh', '-c', RUN_WHILE_STDIN_IS_OPEN],
			{
				env: { ...process.env, POSTGRES_PASSWORD: password },
				stdio: ['pipe', 'ignore', 'ignore']
			}
		);
		return { name, password, server, ended: once(server, 'exit') };
	}),
	({ server, ended }) =>
		Effect.promise(() => {
			server.stdin.end();
			return ended;
		})
);

const patiently = { schedule: Schedule.spaced('100 millis'), times: 300 };

export const startPostgres = Effect.gen(function* () {
	yield* pull;
	const { name, password } = yield* container;
	const url = yield* Effect.tryPromise({
		try: async () => {
			const { stdout } = await promisify(execFile)('docker', ['port', name, '5432']);
			return Redacted.make(`postgres://postgres:${password}@${stdout.trim()}/postgres`);
		},
		catch: missing
	}).pipe(Effect.retry(patiently));
	const admin = yield* Layer.build(PgClient.layer({ url }));
	const run = <A, E>(ask: (sql: SqlClient) => Effect.Effect<A, E>) =>
		Effect.provide(Effect.flatMap(SqlClient, ask), admin);
	yield* run((sql) => sql`SELECT 1`).pipe(Effect.retry(patiently), Effect.mapError(missing));
	let schemas = 0;
	return {
		url,
		emptyDatabase: Effect.gen(function* () {
			const schema = `test_${(schemas += 1)}`;
			yield* run((sql) => sql`CREATE SCHEMA ${sql(schema)}`);
			const client = PgClient.layer({ url, startupParameters: { search_path: schema } });
			const own = new URL(Redacted.value(url));
			own.searchParams.set('options', `-csearch_path=${schema}`);
			return {
				url: Redacted.make(own.href),
				client,
				store: Layer.provide(besideMemory, tablesAlone(client))
			};
		})
	};
});
