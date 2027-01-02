import { createReadStream } from 'node:fs';
import { createServer, type IncomingMessage, type RequestListener } from 'node:http';
import type { AddressInfo } from 'node:net';
import { basename, extname, join } from 'node:path';
import { Readable } from 'node:stream';
import { text } from 'node:stream/consumers';
import { pipeline } from 'node:stream/promises';
import { setTimeout as pause } from 'node:timers/promises';
import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as FetchHttpClient from 'effect/http/FetchHttpClient';
import * as HttpEffect from 'effect/http/HttpEffect';
import * as Latch from 'effect/Latch';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import * as References from 'effect/References';
import * as Schema from 'effect/Schema';
import * as Tracer from 'effect/Tracer';
import { RecordStore, type Notice } from '#repo/source-domain';
import { FileStore, FolderFiles } from '#repo/source-domain/files';
import { actAs } from '../acting.ts';
import { endSessionsOf } from '../acting-live.ts';
import { DemoApi, layerDemo } from '../demo.ts';
import type { FixtureSet } from '../fixtures.ts';
import { Records } from '../records.ts';
import { Tables } from '../tables.ts';
import { rowsBehind } from '../../../../packages/source-domain/src/testing/store.ts';
import { DIST } from './dist.ts';
import { checkKeys } from './known-keys.ts';
import { naming, readable } from './readable.ts';
import { noteCommits, withRows } from './rows.ts';

const LOOPBACK = '127.0.0.1';
const MILLIS_UNTIL_LOST = 50;
const TYPES: Readonly<Record<string, string>> = {
	'.css': 'text/css',
	'.html': 'text/html',
	'.ico': 'image/x-icon',
	'.js': 'text/javascript',
	'.png': 'image/png',
	'.svg': 'image/svg+xml',
	'.woff2': 'font/woff2'
};

type Handle = (request: Request) => Promise<Response>;
interface Exchange {
	readonly asked: string;
	answered: string;
}

const Written = Schema.fromJsonString(
	Schema.Struct({
		exit: Schema.Struct({
			value: Schema.Struct({
				commits: Schema.Array(Schema.Struct({ stream: Schema.String, version: Schema.Int }))
			})
		})
	})
);
const COMMANDS = DemoApi.commands.map(({ tag }) => `"tag":"${tag}"`);
const commitsIn = ({ asked, answered }: Exchange) =>
	COMMANDS.some((tag) => asked.includes(tag))
		? answered
				.split('\n')
				.flatMap((line) => Option.toArray(Schema.decodeUnknownOption(Written)(line)))
				.flatMap(({ exit }) => exit.value.commits)
		: [];

const listenOnLoopback = Effect.fn(function* (
	handle: Handle,
	files: Handle,
	filesAt: string,
	heardBy: (exchange: Exchange) => void
) {
	let droppedCommand: string | undefined;
	let uploadStopsAt = Infinity;
	let filesAreCut = false;
	const arriving = async function* (chunks: IncomingMessage) {
		let bytes = 0;
		for await (const chunk of chunks) {
			bytes += chunk.length;
			if (bytes >= uploadStopsAt) {
				chunks.socket.destroy();
				throw new Error('The connection of the upload ends here');
			}
			yield chunk;
		}
	};
	const served = new Map<string, RequestListener>();
	const traffic: Exchange[] = [];
	const filesOpened: string[] = [];
	const server = createServer(async (incoming, outgoing) => {
		try {
			const path = incoming.url ?? '/';
			const headers = Object.fromEntries(
				Object.entries(incoming.headers).map(([name, value]) => [name, `${value}`])
			);
			if (path.startsWith(`${filesAt}?`)) {
				if (filesAreCut) return void incoming.socket.destroy();
				const answered = await files(
					new Request(`http://${LOOPBACK}${path}`, {
						method: incoming.method,
						headers,
						...(incoming.method === 'PUT' && {
							body: Readable.toWeb(Readable.from(arriving(incoming))),
							duplex: 'half'
						})
					} as RequestInit)
				);
				if (incoming.method === 'GET') filesOpened.push(path);
				outgoing.writeHead(answered.status, Object.fromEntries(answered.headers));
				await pipeline(answered.body ?? [], outgoing);
				return;
			}
			if (incoming.method === 'GET') {
				const own = served.get(path);
				if (own) return own(incoming, outgoing);
				const file = path.startsWith('/assets/') ? join('assets', basename(path)) : 'index.html';
				outgoing.setHeader('content-type', TYPES[extname(file)] ?? 'application/octet-stream');
				await pipeline(createReadStream(join(DIST, file)), outgoing);
				return;
			}
			const body = await text(incoming);
			const exchange = { asked: body, answered: '' };
			traffic.push(exchange);
			const response = await handle(
				new Request(`http://${LOOPBACK}${incoming.url}`, {
					method: incoming.method,
					headers,
					body
				})
			);
			if (droppedCommand && body.includes(`"tag":"${droppedCommand}"`)) {
				droppedCommand = undefined;
				exchange.answered = await response.text();
				heardBy(exchange);
				await pause(MILLIS_UNTIL_LOST);
				incoming.socket.destroy();
				return;
			}
			outgoing.writeHead(response.status, Object.fromEntries(response.headers));
			const decoder = new TextDecoder();
			const heard = async function* (chunks: AsyncIterable<Uint8Array>) {
				for await (const chunk of chunks) {
					exchange.answered += decoder.decode(chunk, { stream: true });
					heardBy(exchange);
					yield chunk;
				}
			};
			await pipeline(response.body ?? [], heard, outgoing);
		} catch {
			outgoing.destroy();
		}
	});
	const listen = (port: number) =>
		Effect.callback<void>((resume) => {
			server.listen(port, LOOPBACK, () => resume(Effect.void));
		});
	const cut = Effect.callback<void>((resume) => {
		server.close(() => resume(Effect.void));
		server.closeAllConnections();
	});
	yield* Effect.acquireRelease(listen(0), () => cut);
	const { port } = server.address() as AddressInfo;
	return {
		url: `http://${LOOPBACK}:${port}`,
		cut,
		traffic,
		filesOpened,
		serve: (path: string, answer: RequestListener) => void served.set(path, answer),
		restore: listen(port),
		stopUploadAt: (bytes: number) =>
			Effect.sync(() => {
				uploadStopsAt = bytes;
			}),
		cutFiles: (areCut: boolean) =>
			Effect.sync(() => {
				filesAreCut = areCut;
			}),
		dropReplyTo: (command: string) =>
			Effect.sync(() => {
				droppedCommand = command;
			})
	};
});

const observeReads = () => {
	const next = new Map<string, () => void>();
	const reached = (span: string) => {
		next.get(span)?.();
		next.delete(span);
	};
	class ReadSpan extends Tracer.NativeSpan {
		override end(...ended: Parameters<Tracer.Span['end']>) {
			super.end(...ended);
			reached(this.name);
		}
	}
	return {
		tracer: Tracer.make({
			span: (options) => {
				const parent = Option.getOrUndefined(options.parent);
				if (options.name.startsWith('Domain.caughtUp ') && parent?._tag === 'Span')
					reached(parent.name);
				return new ReadSpan(options);
			}
		}),
		nextRead: (query: string) =>
			Effect.sync(() => {
				const { promise, resolve } = Promise.withResolvers<void>();
				next.set(`Domain.query ${query}`, resolve);
				return { waitsOrAnswered: Effect.promise(() => promise) };
			})
	};
};

export const startDemo = Effect.fn(function* (
	set: FixtureSet,
	store: Layer.Layer<RecordStore> = RecordStore.layerMemory
) {
	const rows = Latch.makeUnsafe(true);
	yield* checkKeys(set);
	const services = yield* Layer.build(layerDemo(set, rowsBehind(rows)(store))).pipe(
		Effect.catchDefect((defect) => Effect.die(readable(defect))),
		Effect.provideService(References.MinimumLogLevel, 'Warn')
	);
	const { fetch } = yield* Effect.provide(DemoApi, services);
	const { tracer, nextRead } = observeReads();
	const { at, answer } = yield* Effect.provide(FolderFiles, services);
	const connection = yield* listenOnLoopback(
		HttpEffect.toWebHandler(Effect.provideService(fetch, Tracer.Tracer, tracer)),
		HttpEffect.toWebHandler(answer),
		at,
		(exchange) => noteCommits(services, commitsIn(exchange))
	);
	const clientOf = (person: string) =>
		DemoApi.clientHttp(connection.url).pipe(
			Effect.provide([FetchHttpClient.layer, actAs(person)]),
			Effect.map((client) => naming(withRows(client, DemoApi, services, rows)))
		);
	let written = 0;
	const changePerson = (
		id: string,
		changes: Partial<Pick<FixtureSet['persons'][number], 'name' | 'role' | 'teamIds'>>
	) =>
		Effect.flatMap(Effect.provide(Tables, services), ({ persons }) =>
			Effect.flatMap(persons.all({ where: { id } }), (found) =>
				persons.write(
					found.map((person) => ({
						id,
						row: { ...person, ...changes },
						stream: 'script',
						seq: (written += 1)
					}))
				)
			)
		);
	return {
		...connection,
		client: yield* clientOf('1'),
		stored: (key: string) =>
			Effect.flatMap(Effect.provide(FileStore, services), ({ head }) => head(key)),
		clientOf,
		notify: (notice: Notice) =>
			Effect.provide(
				Effect.flatMap(Records.Notices, (notices) => notices.send(notice)),
				services
			),
		rows,
		nextRead,
		loseKeyOf: (subject: string) =>
			Effect.provide(
				Effect.flatMap(Domain.Vault, (vault) => vault.shred(subject)),
				services
			),
		endSessionsOf: (person: string) => Effect.provide(endSessionsOf(person), services),
		changePerson,
		makeMember: (id: string) => changePerson(id, { role: 'member' })
	};
});
