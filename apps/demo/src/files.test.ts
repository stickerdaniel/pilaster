import * as Effect from 'effect/Effect';
import * as Redacted from 'effect/Redacted';
import * as HttpEffect from 'effect/http/HttpEffect';
import { expect, test } from 'vitest';
import { FileStore, FolderFiles } from '#repo/source-domain/files';
import { FilesLive, FirstFiles } from './files.ts';
import { dataSheet } from './parts/data-sheet.ts';

const PDF = 'application/pdf';
const LARGE = 8_000_000;

test('the demo keeps its own files and drops the oldest upload before it holds 20 MB', () =>
	Effect.gen(function* () {
		const { put } = yield* FirstFiles;
		const { answer } = yield* FolderFiles;
		const { upload, head } = yield* FileStore;
		yield* put({ key: 'Part/hinge/sheet', type: PDF }, dataSheet);
		const uploads = ['first', 'second', 'third'].map((name) => `Part/hinge/${name}`);
		for (const key of uploads) {
			const { address, headers } = yield* upload({ key, type: PDF, size: LARGE });
			const { status } = yield* Effect.promise(() =>
				HttpEffect.toWebHandler(answer)(
					new Request(new URL(Redacted.value(address), 'http://localhost'), {
						method: 'PUT',
						headers: { ...headers, 'content-length': String(LARGE) },
						body: new Uint8Array(LARGE)
					})
				)
			);
			expect(status).toBe(200);
		}
		const sizes = yield* Effect.forEach(['Part/hinge/sheet', ...uploads], (key) =>
			Effect.map(head(key), (found) => found?.size ?? null)
		);
		expect(sizes).toEqual([dataSheet.length, null, LARGE, LARGE]);
	}).pipe(Effect.provide(FilesLive), Effect.runPromise));
