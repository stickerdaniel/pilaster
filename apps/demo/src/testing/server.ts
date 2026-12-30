import { createReadStream } from 'node:fs';
import { createServer, type IncomingMessage, type RequestListener } from 'node:http';
import type { AddressInfo } from 'node:net';
import { basename, extname, join } from 'node:path';
import { Readable } from 'node:stream';
import { text } from 'node:stream/consumers';
import { pipeline } from 'node:stream/promises';
import * as Clock from 'effect/Clock';
import * as Effect from 'effect/Effect';
import * as FetchHttpClient from 'effect/http/FetchHttpClient';
import * as HttpEffect from 'effect/http/HttpEffect';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import * as References from 'effect/References';
import * as SchemaIssue from 'effect/SchemaIssue';
import * as Tracer from 'effect/Tracer';
import type { Notice, RecordStore } from '#repo/source-domain';
import { FileStore, FolderFiles } from '#repo/source-domain/files';
import { actAs } from '../acting.ts';
import { endSessionsOf } from '../acting-live.ts';
import { DemoApi, layerDemo } from '../demo.ts';
import type { FixtureSet } from '../fixtures.ts';
import { Records } from '../records.ts';
import { BookingIndexGate, Tables } from '../tables.ts';
import { DIST } from './dist.ts';

const LOOPBACK = '127.0.0.1';
const TYPES: Readonly<Record<string, string>> = {
	'.css': 'text/css',
	'.html': 'text/html',
	'.js': 'text/javascript',
	'.woff2': 'font/woff2'
};

type Handle = (request: Request) => Promise<Response>;

const listenOnLoopback = Effect.fn(function* (handle: Handle, files: Handle, filesAt: string) {
	let droppedCommand: string | undefined;
	let uploadStopsAt = Infinity;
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
	const traffic: Array<{ readonly asked: string; answered: string }> = [];
	const server = createServer(async (incoming, outgoing) => {
		try {
			const path = incoming.url ?? '/';
			const headers = Object.fromEntries(
				Object.entries(incoming.headers).map(([name, value]) => [name, `${value}`])
			);
			if (path.startsWith(`${filesAt}?`)) {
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
				incoming.socket.destroy();
				return;
			}
			outgoing.writeHead(response.status, Object.fromEntries(response.headers));
			const decoder = new TextDecoder();
			const heard = async function* (chunks: AsyncIterable<Uint8Array>) {
				for await (const chunk of chunks) {
					exchange.answered += decoder.decode(chunk, { stream: true });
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
		serve: (path: string, answer: RequestListener) => void served.set(path, answer),
		restore: listen(port),
		stopUploadAt: (bytes: number) =>
			Effect.sync(() => {
				uploadStopsAt = bytes;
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

const readable = (defect: unknown) =>
	defect instanceof Error && SchemaIssue.isIssue(defect.cause)
		? Object.assign(defect, {
				message: SchemaIssue.makeFormatterDefault()(defect.cause),
				cause: undefined
			})
		: defect;

const startingAt = (now: number, real: Clock.Clock): Clock.Clock => {
	const shift = now - real.currentTimeMillisUnsafe();
	const nanos = BigInt(shift) * 1_000_000n;
	return {
		currentTimeMillisUnsafe: () => real.currentTimeMillisUnsafe() + shift,
		currentTimeMillis: Effect.map(real.currentTimeMillis, (at) => at + shift),
		currentTimeNanosUnsafe: () => real.currentTimeNanosUnsafe() + nanos,
		currentTimeNanos: Effect.map(real.currentTimeNanos, (at) => at + nanos),
		monotonicTimeNanosUnsafe: () => real.monotonicTimeNanosUnsafe(),
		monotonicTimeNanos: real.monotonicTimeNanos,
		sleep: (duration) => real.sleep(duration)
	};
};

export const startDemo = Effect.fn(function* (
	set: FixtureSet,
	store?: Layer.Layer<RecordStore>,
	now?: number
) {
	const real = yield* Clock.Clock;
	const clock = now === undefined ? real : startingAt(now, real);
	const services = yield* Layer.build(layerDemo(set, store)).pipe(
		Effect.provideService(Clock.Clock, clock),
		Effect.catchDefect((defect) => Effect.die(readable(defect))),
		Effect.provideService(References.MinimumLogLevel, 'Warn')
	);
	const { fetch } = yield* Effect.provide(DemoApi, services);
	const { tracer, nextRead } = observeReads();
	const { at, answer } = yield* Effect.provide(FolderFiles, services);
	const connection = yield* listenOnLoopback(
		HttpEffect.toWebHandler(
			fetch.pipe(
				Effect.provideService(Tracer.Tracer, tracer),
				Effect.provideService(Clock.Clock, clock)
			)
		),
		HttpEffect.toWebHandler(Effect.provideService(answer, Clock.Clock, clock)),
		at
	);
	const client = yield* DemoApi.clientHttp(connection.url).pipe(
		Effect.provide([FetchHttpClient.layer, actAs('1')])
	);
	const bookingIndex = yield* Effect.provide(BookingIndexGate, services);
	const clientOf = (person: string) =>
		DemoApi.clientHttp(connection.url).pipe(Effect.provide([FetchHttpClient.layer, actAs(person)]));
	return {
		...connection,
		client,
		stored: (key: string) =>
			Effect.flatMap(Effect.provide(FileStore, services), ({ head }) => head(key)),
		clientOf,
		notify: (notice: Notice) =>
			Effect.provide(
				Effect.flatMap(Records.Notices, (notices) => notices.send(notice)),
				services
			),
		bookingIndex,
		nextRead,
		endSessionsOf: (person: string) => Effect.provide(endSessionsOf(person), services),
		makeMember: (id: string) =>
			Effect.flatMap(Effect.provide(Tables, services), ({ persons }) =>
				Effect.flatMap(persons.all({ where: { id } }), (found) =>
					persons.write(
						found.map((person) => ({
							id,
							row: { ...person, role: 'member' },
							stream: 'script',
							seq: 1
						}))
					)
				)
			)
	};
});
