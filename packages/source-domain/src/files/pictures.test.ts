import * as Effect from 'effect/Effect';
import type * as Scope from 'effect/Scope';
import { expect, test } from 'vitest';
import {
	EMPTY,
	keyIn,
	makeBucket,
	openTools,
	PDF,
	PHOTO,
	pictured,
	requested,
	SEALED,
	SMALL,
	type OpenTools
} from '../testing/tools.ts';

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));
const open = Effect.suspend(() => openTools({ files: makeBucket().store }));

const smallAt = (key: string) => ({ key, address: `https://files.test/open/${key}.small` });
const keep = Effect.fn(function* ({ ada }: OpenTools, id: string, more: object = {}) {
	const photo = yield* pictured(ada, id);
	const { commits: atLeast } = yield* ada.CreateTool({ id, ...EMPTY, ...more, photo });
	return { id, key: photo.key, atLeast };
});

test('the two addresses for a picture are for the picture and for its small copy', () =>
	run(
		Effect.gen(function* () {
			const { ada, as } = yield* open;
			const { key } = yield* pictured(ada, 'drill');
			const at = `https://files.test/upload/${key}`;
			expect(yield* ada.ToolUpload({ id: 'drill', key })).toEqual({
				address: at,
				headers: { 'content-type': PHOTO.type },
				small: { address: `${at}.small`, headers: { 'content-type': 'image/jpeg' } }
			});
			const bo = yield* as('bo');
			expect(yield* Effect.flip(bo.ToolUpload({ id: 'drill', key }))).toMatchObject({
				_tag: 'FileRefused'
			});
		})
	));

test('a picture needs a small copy of up to 200 kB, and another file takes none', () =>
	run(
		Effect.gen(function* () {
			const { ada } = yield* open;
			const ask = { id: 'drill', field: 'photo', ...PHOTO } as const;
			const refused = (asked: Parameters<typeof ada.RequestToolFile>[0]) =>
				Effect.map(Effect.flip(ada.RequestToolFile(asked)), (failure) =>
					'text' in failure ? failure.text : failure._tag
				);
			const needs = 'This field takes a picture with a small copy of up to 200 kB.';
			yield* ada.RequestToolFile({ ...ask, small: 200_000 });
			expect(yield* refused({ ...ask, small: 200_001 })).toBe(needs);
			expect(yield* refused(ask)).toBe(needs);
			expect(yield* refused({ ...ask, type: 'image/svg+xml', small: SMALL })).toBe(
				'This field takes image/png, image/jpeg, image/webp, image/gif, image/avif.'
			);
			expect(yield* refused({ ...ask, field: 'manual', ...PDF, small: SMALL })).toBe(
				'This field takes no small copy.'
			);
			expect(yield* refused({ ...ask, id: 'a'.repeat(652), small: SMALL })).toContain(
				'is too long for a file'
			);
		})
	));

test('one request answers the small copies of a page, in a part too', () =>
	run(
		Effect.gen(function* () {
			const tools = yield* open;
			const { ada } = tools;
			const drill = yield* keep(tools, 'drill');
			const photo = yield* pictured(ada, 'saw', 'views.photo');
			const manual = yield* requested(ada, 'saw');
			const views = [{ id: 'v1', from: 'Above', photo }];
			const { commits: atLeast } = yield* ada.CreateTool({ id: 'saw', ...EMPTY, manual, views });
			const pictures = [
				{ id: 'drill', key: drill.key },
				{ id: 'saw', key: photo.key },
				{ id: 'saw', key: manual.key },
				{ id: 'saw', key: drill.key },
				{ id: 'drill', key: keyIn('drill', 'x') },
				{ id: 'nobody', key: keyIn('nobody', 'x') }
			];
			expect(yield* ada.ToolPictures({ pictures }, { atLeast })).toEqual([
				smallAt(drill.key),
				smallAt(photo.key)
			]);
		})
	));

test('a person gets no address of a picture that they may not see', () =>
	run(
		Effect.gen(function* () {
			const tools = yield* open;
			const { ada, as } = tools;
			const shown = yield* keep(tools, 'shown');
			const sealed = yield* keep(tools, 'sealed', { name: SEALED });
			const { atLeast, ...hidden } = yield* keep(tools, 'hidden', { isHidden: true });
			const pictures = [shown, sealed, hidden].map(({ id, key }) => ({ id, key }));
			const seenBy = (client: typeof ada) =>
				Effect.map(client.ToolPictures({ pictures }, { atLeast }), (found) =>
					found.map(({ key }) => key)
				);
			expect(yield* seenBy(ada)).toEqual([shown.key, sealed.key, hidden.key]);
			const kim = yield* as('kim');
			expect(yield* seenBy(kim)).toEqual([shown.key]);
			for (const { id, key } of [sealed, hidden])
				expect(yield* kim.ToolFile({ id, key })).toBeNull();
			expect(yield* Effect.flip(seenBy(yield* as('gil')))).toMatchObject({ _tag: 'NotAllowed' });
		})
	));

test('a picture that the record names no more has no address', () =>
	run(
		Effect.gen(function* () {
			const tools = yield* open;
			const { ada } = tools;
			const { id, key } = yield* keep(tools, 'drill');
			const next = yield* pictured(ada, 'drill');
			const { commits: atLeast } = yield* ada.UpdateTool({
				id,
				revision: 1,
				changes: { photo: next }
			});
			const pictures = [
				{ id, key },
				{ id, key: next.key }
			];
			expect(yield* ada.ToolPictures({ pictures }, { atLeast })).toEqual([smallAt(next.key)]);
			yield* ada.ArchiveTool({ id });
			const { commits: gone } = yield* ada.DeleteTool({ id });
			expect(yield* ada.ToolPictures({ pictures }, { atLeast: gone })).toEqual([]);
		})
	));

test('a record and its history hold the name of a picture and no address', () =>
	run(
		Effect.gen(function* () {
			const tools = yield* open;
			const { atLeast, id, key } = yield* keep(tools, 'drill');
			const found = yield* tools.ada.ToolDetails({ id }, { atLeast });
			expect(found?.record.photo).toEqual({ key, name: 'Front.webp', ...PHOTO });
			expect(JSON.stringify(found)).not.toContain('files.test');
		})
	));
