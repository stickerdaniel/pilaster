import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { text } from 'node:stream/consumers';
import { pipeline } from 'node:stream/promises';
import * as Effect from 'effect/Effect';
import * as FetchHttpClient from 'effect/http/FetchHttpClient';
import * as HttpEffect from 'effect/http/HttpEffect';
import * as Layer from 'effect/Layer';
import * as References from 'effect/References';
import { actAs } from '../acting.ts';
import { endSessionsOf } from '../acting-live.ts';
import { DemoApi, layerDemo } from '../demo.ts';
import type { FixtureSet } from '../fixtures.ts';
import { BookingIndexGate, Tables } from '../tables.ts';

const LOOPBACK = '127.0.0.1';

const listenOnLoopback = Effect.fn(function* (handle: (request: Request) => Promise<Response>) {
	let droppedCommand: string | undefined;
	const server = createServer(async (incoming, outgoing) => {
		try {
			const body = await text(incoming);
			const headers = Object.entries(incoming.headers).map(([name, value]) => [name, `${value}`]);
			const response = await handle(
				new Request(`http://${LOOPBACK}${incoming.url}`, {
					method: incoming.method,
					headers: Object.fromEntries(headers),
					body
				})
			);
			if (droppedCommand && body.includes(`"tag":"${droppedCommand}"`)) {
				droppedCommand = undefined;
				await response.text();
				incoming.socket.destroy();
				return;
			}
			outgoing.writeHead(response.status, Object.fromEntries(response.headers));
			await pipeline(response.body ?? [], outgoing);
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
		restore: listen(port),
		dropReplyTo: (command: string) =>
			Effect.sync(() => {
				droppedCommand = command;
			})
	};
});

export const startDemo = Effect.fn(function* (set: FixtureSet) {
	const services = yield* Layer.build(layerDemo(set)).pipe(
		Effect.provideService(References.MinimumLogLevel, 'Warn')
	);
	const { fetch } = yield* Effect.provide(DemoApi, services);
	const connection = yield* listenOnLoopback(HttpEffect.toWebHandler(fetch));
	const client = yield* DemoApi.clientHttp(connection.url).pipe(
		Effect.provide([FetchHttpClient.layer, actAs('1')])
	);
	const bookingIndex = yield* Effect.provide(BookingIndexGate, services);
	const clientOf = (person: string) =>
		DemoApi.clientHttp(connection.url).pipe(Effect.provide([FetchHttpClient.layer, actAs(person)]));
	return {
		...connection,
		client,
		clientOf,
		bookingIndex,
		endSessionsOf: (person: string) => Effect.provide(endSessionsOf(person), services),
		makeMember: (id: string) =>
			Effect.map(Effect.provide(Tables, services), ({ persons }) => {
				const person = persons.get(id);
				if (person) persons.set(id, { ...person, role: 'member' });
			})
	};
});
