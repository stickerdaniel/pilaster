import { readdir, readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join } from 'node:path';
import * as NodeFileSystem from '@effect/platform-node/NodeFileSystem';
import * as NodeHttpServer from '@effect/platform-node/NodeHttpServer';
import { expect, test } from '@playwright/test';
import * as Effect from 'effect/Effect';
import * as HttpRouter from 'effect/http/HttpRouter';
import * as HttpServer from 'effect/http/HttpServer';
import * as HttpServerRequest from 'effect/http/HttpServerRequest';
import * as HttpServerResponse from 'effect/http/HttpServerResponse';
import * as Layer from 'effect/Layer';
import * as ManagedRuntime from 'effect/ManagedRuntime';
import * as Redacted from 'effect/Redacted';
import * as Schema from 'effect/Schema';
import { FileStore, folderRoute, layerFolder } from '#repo/source-domain/files';
import { DIST } from '../src/testing/dist.ts';
import { openByClick } from './picker.ts';

const TYPES: Readonly<Record<string, string>> = {
	'.html': 'text/html',
	'.js': 'text/javascript',
	'.css': 'text/css',
	'.woff2': 'font/woff2'
};
const Asked = Schema.Struct({
	name: Schema.String,
	type: Schema.String,
	size: Schema.NumberFromString
});

const giveFile = (path: string) =>
	Effect.promise(() => readFile(join(DIST, path))).pipe(
		Effect.map((body) =>
			HttpServerResponse.uint8Array(body, { contentType: TYPES[extname(path)] ?? 'text/plain' })
		)
	);

const routes = Layer.mergeAll(
	folderRoute,
	HttpRouter.add('GET', '/', giveFile('e2e/files.html')),
	HttpRouter.add('GET', '/assets/*', ({ url }) => giveFile(url)),
	HttpRouter.add(
		'GET',
		'/allow',
		Effect.gen(function* () {
			const { name, type, size } = yield* HttpServerRequest.schemaSearchParams(Asked);
			const { address } = yield* (yield* FileStore).upload({ key: `papers/${name}`, type, size });
			return HttpServerResponse.text(Redacted.value(address));
		}).pipe(Effect.orDie)
	)
);

test('a folder takes the chosen file once and gives it back', async ({
	page,
	browserName
}, info) => {
	if (browserName === 'webkit') await page.addInitScript(openByClick);
	const folder = info.outputPath('stored');
	const storage = ManagedRuntime.make(
		HttpRouter.serve(routes, { disableLogger: true, disableListenLog: true }).pipe(
			Layer.provideMerge(layerFolder({ folder }).pipe(Layer.provide(NodeFileSystem.layer))),
			Layer.provideMerge(NodeHttpServer.layer(createServer, { host: '127.0.0.1', port: 0 }))
		)
	);
	try {
		const { address } = await storage.runPromise(HttpServer.HttpServer);
		if (address._tag === 'UnixPathAddress') throw new Error('The server has no port.');
		const origin = `http://127.0.0.1:${address.port}`;
		await page.goto(origin);
		const papers = page.getByRole('group', { name: 'Papers' });
		const choose = async () => {
			const [chooser] = await Promise.all([
				page.waitForEvent('filechooser'),
				papers.getByRole('button', { name: /files$/ }).click()
			]);
			await chooser.setFiles({ name: 'Prüfung.step', mimeType: '', buffer: content });
		};
		const content = Buffer.from(Array.from({ length: 3_000_000 }, (_, index) => index % 251));
		await choose();
		const [first, second] = [0, 1].map((nth) => papers.getByRole('listitem').nth(nth));
		await expect(first!.getByRole('button', { name: 'Download Prüfung.step' })).toBeVisible();

		const key = 'papers/Prüfung.step';
		const { head, opened } = await storage.runPromise(
			Effect.gen(function* () {
				const files = yield* FileStore;
				const head = yield* files.head(key);
				const opened = yield* files.open({ key, type: head?.type ?? '', name: 'Prüfung.step' });
				return { head, opened: Redacted.value(opened) };
			})
		);
		expect(head).toMatchObject({ size: 3_000_000 });
		const given = await fetch(new URL(opened, origin));
		expect(content.equals(Buffer.from(await given.arrayBuffer()))).toBe(true);

		await choose();
		await expect(second!.getByRole('alert')).toHaveText(
			'Prüfung.step: The storage has a file in this place already.'
		);
		expect(await readdir(join(folder, 'arriving'))).toEqual([]);
	} finally {
		await storage.dispose();
	}
});
