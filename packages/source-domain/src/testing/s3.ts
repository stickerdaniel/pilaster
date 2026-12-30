import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { promisify } from 'node:util';
import * as Effect from 'effect/Effect';
import * as Schedule from 'effect/Schedule';
import * as Schema from 'effect/Schema';
import { returnToRealDay } from '../../../../test-day.ts';

const IMAGE = 'versity/versitygw:v1.12.0';
const BUCKET = 'shop';
const SERVE_WHILE_STDIN_IS_OPEN = `mkdir /data/${BUCKET} && { versitygw --quiet posix /data & cat >/dev/null; }`;

class S3Missing extends Schema.TaggedError<S3Missing>()('S3Missing', { reason: Schema.String }) {
	override get message() {
		return `These tests run against a server that speaks S3. They start ${IMAGE} with the command docker, and that failed: ${this.reason}. Install Docker, start its daemon, and run the tests again.`;
	}
}

const docker = (...args: readonly string[]) =>
	Effect.tryPromise({
		try: async () => (await promisify(execFile)('docker', args)).stdout.trim(),
		catch: (cause) =>
			new S3Missing({ reason: cause instanceof Error ? cause.message : String(cause) })
	});

const patiently = { schedule: Schedule.spaced('100 millis'), times: 300 };

export const startS3 = Effect.gen(function* () {
	yield* Effect.sync(returnToRealDay);
	yield* docker('image', 'inspect', IMAGE).pipe(
		Effect.catch(() => docker('pull', '--quiet', IMAGE))
	);
	const name = `files-test-${crypto.randomUUID()}`;
	const secret: string = crypto.randomUUID();
	yield* Effect.acquireRelease(
		Effect.sync(() => {
			const server = spawn(
				'docker',
				[
					'run',
					'--rm',
					'--interactive',
					'--publish=127.0.0.1::7070',
					'--tmpfs=/data',
					'--env=ROOT_ACCESS_KEY',
					'--env=ROOT_SECRET_KEY',
					`--label=folder=${process.cwd()}`,
					'--entrypoint=sh',
					'--name',
					name,
					IMAGE,
					'-c',
					SERVE_WHILE_STDIN_IS_OPEN
				],
				{
					env: { ...process.env, ROOT_ACCESS_KEY: 'tester', ROOT_SECRET_KEY: secret },
					stdio: ['pipe', 'ignore', 'ignore']
				}
			);
			return { server, ended: once(server, 'exit') };
		}),
		({ server, ended }) =>
			Effect.promise(() => {
				server.stdin.end();
				return ended;
			})
	);
	const endpoint = `http://${yield* docker('port', name, '7070').pipe(Effect.retry(patiently))}`;
	yield* Effect.tryPromise({
		try: () => fetch(endpoint),
		catch: () => new S3Missing({ reason: 'it does not answer' })
	}).pipe(Effect.retry(patiently));
	return { endpoint, bucket: BUCKET, region: 'us-east-1', accessKey: 'tester', secret };
});
