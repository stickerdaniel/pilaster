import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Redacted from 'effect/Redacted';
import * as Scope from 'effect/Scope';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { eventually } from '../testing/erasing.ts';
import { openStorage } from '../testing/storages.ts';
import { EMPTY, openTools, type OpenTools } from '../testing/tools.ts';

const BODY = 'the manual of a drill';
const PDF = { type: 'application/pdf', size: BODY.length } as const;

describe.each(['folder', 'S3'] as const)('a storage of the kind %s', (kind) => {
	const scope = Scope.makeUnsafe();
	const run = <A, E>(effect: Effect.Effect<A, E, Scope.Scope>) =>
		Effect.runPromise(Effect.provideService(effect, Scope.Scope, scope));

	let storage: Effect.Success<ReturnType<typeof openStorage>>;
	let tools: OpenTools;
	beforeAll(async () => {
		storage = await run(openStorage(kind));
		tools = await run(openTools({ files: storage.store }));
	}, 120_000);
	afterAll(() => run(Scope.close(scope, Exit.void)));

	const urlOf = (address: string) => storage.urlOf(Redacted.make(address));
	const upload = Effect.fn(function* (id: string, body = BODY) {
		const { reply } = yield* tools.ada.RequestToolFile({ id, field: 'manual', ...PDF });
		const { address, headers } = yield* tools.ada.ToolUpload({ id, key: reply.key });
		const put = (body: string) =>
			Effect.promise(() => fetch(urlOf(address), { method: 'PUT', headers, body }));
		const { status } = yield* put(body);
		return { file: { key: reply.key, name: 'Bohrer.pdf', ...PDF }, status, put };
	});

	test('a file goes from the announcement to the storage and opens from the record', () =>
		run(
			Effect.gen(function* () {
				const { ada } = tools;
				const { file, status, put } = yield* upload('drill');
				expect(status).toBe(200);
				expect((yield* put(BODY.replace('drill', 'thief'))).status).toBe(412);
				const { commits: atLeast } = yield* ada.CreateTool({ id: 'drill', ...EMPTY, manual: file });
				const opened = yield* ada.ToolFile({ id: 'drill', key: file.key }, { atLeast });
				const answer = yield* Effect.promise(() => fetch(urlOf(opened?.address ?? '')));
				expect(yield* Effect.promise(() => answer.text())).toBe(BODY);
				expect(answer.headers.get('content-disposition')).toContain('Bohrer.pdf');
			})
		));

	test('the storage refuses one byte more than somebody announced', () =>
		run(
			Effect.gen(function* () {
				const { file, status } = yield* upload('saw', `${BODY}!`);
				expect(status).toBe(403);
				expect(yield* storage.store.head(file.key)).toBeNull();
			})
		));

	const uploadPicture = Effect.fn(function* (id: string) {
		const about = { type: 'image/png', size: BODY.length } as const;
		const asked = { id, field: 'photo', ...about, small: 5 } as const;
		const { reply } = yield* tools.ada.RequestToolFile(asked);
		const { small, ...whole } = yield* tools.ada.ToolUpload({ id, key: reply.key });
		const put = ({ address, headers }: typeof whole, body: string) =>
			Effect.promise(async () => {
				const { status } = await fetch(urlOf(address), { method: 'PUT', headers, body });
				return status;
			});
		return {
			photo: { key: reply.key, name: 'Bohrer.png', ...about },
			whole: put(whole, BODY),
			small: (body: string) => put(small ?? whole, body)
		};
	});
	const found = (address: string) =>
		Effect.promise(async () => {
			const answer = await fetch(urlOf(address));
			const { status, headers } = answer;
			const disposition = headers.get('content-disposition') ?? '';
			return { status, body: await answer.text(), type: headers.get('content-type'), disposition };
		});

	test('a picture and its small copy open, and the copy takes no other size', () =>
		run(
			Effect.gen(function* () {
				const { ada } = tools;
				const { photo, whole, small } = yield* uploadPicture('lamp');
				expect(yield* small('large!')).toBe(403);
				expect(yield* small('small')).toBe(200);
				expect(yield* small('other')).toBe(412);
				expect(yield* whole).toBe(200);
				const { commits: atLeast } = yield* ada.CreateTool({ id: 'lamp', ...EMPTY, photo });
				const asked = { id: 'lamp', key: photo.key };
				const [copy] = yield* ada.ToolPictures({ pictures: [asked] }, { atLeast });
				expect(yield* found(copy?.address ?? '')).toMatchObject({
					status: 200,
					body: 'small',
					type: 'image/jpeg'
				});
				const shown = yield* ada.ToolFile(asked);
				expect(yield* found(shown?.address ?? '')).toMatchObject({
					body: BODY,
					disposition: expect.stringMatching(/^inline;/)
				});
				const saved = yield* ada.ToolFile({ ...asked, saves: true });
				expect(yield* found(saved?.address ?? '')).toMatchObject({
					body: BODY,
					disposition: expect.stringMatching(/^attachment;.*Bohrer\.png/)
				});
				yield* storage.store.remove(photo.key);
				for (const address of [copy?.address, shown?.address])
					expect((yield* found(address ?? '')).status).toBe(404);
			})
		));

	test('the deletion for good takes a picture and its small copy out of the storage', () =>
		run(
			Effect.gen(function* () {
				const { ada } = tools;
				const { photo, whole, small } = yield* uploadPicture('bowl');
				yield* whole;
				yield* small('small');
				yield* ada.CreateTool({ id: 'bowl', ...EMPTY, photo });
				yield* ada.ArchiveTool({ id: 'bowl' });
				yield* ada.DeleteTool({ id: 'bowl' });
				for (const key of [photo.key, `${photo.key}.small`])
					yield* eventually(storage.store.head(key), (head) => head === null);
			})
		));

	test('the deletion for good takes the file out of the storage', () =>
		run(
			Effect.gen(function* () {
				const { ada } = tools;
				const [{ file }, { file: left }] = yield* Effect.all([upload('mug'), upload('mug')]);
				yield* ada.CreateTool({ id: 'mug', ...EMPTY, manual: file });
				yield* ada.ArchiveTool({ id: 'mug' });
				expect(yield* storage.store.head(left.key)).toEqual(PDF);
				yield* ada.DeleteTool({ id: 'mug' });
				for (const { key } of [file, left])
					yield* eventually(storage.store.head(key), (head) => head === null);
			})
		));
});
