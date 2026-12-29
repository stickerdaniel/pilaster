import * as Effect from 'effect/Effect';
import type * as Scope from 'effect/Scope';
import { expect, test } from 'vitest';
import { EMPTY, makeBucket, openTools, PDF, type PersonId } from '../testing/tools.ts';

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

const open = Effect.gen(function* () {
	const { ada, sourceAs } = yield* openTools({ files: makeBucket().store });
	const filesOf = (person: PersonId) =>
		Effect.flatMap(sourceAs(person), ({ files = Effect.die('No files') }) => files);
	return { client: ada, ada: yield* filesOf('ada'), filesOf };
});
const manual = { id: 'drill', field: 'manual', ...PDF };

test('a file goes from its announcement to a saved record and opens', () =>
	run(
		Effect.gen(function* () {
			const { client, ada } = yield* open;
			const { key } = yield* ada.announce(manual, { commandId: 'one' });
			expect(yield* ada.announce(manual, { commandId: 'one' })).toEqual({ key });
			expect(yield* ada.upload({ id: 'drill', key })).toEqual({
				address: `https://files.test/upload/${key}`,
				headers: { 'content-type': PDF.type }
			});
			const file = { key, name: 'Rechnung März.pdf', ...PDF };
			const { commits: atLeast } = yield* client.CreateTool({
				id: 'drill',
				...EMPTY,
				manual: file
			});
			yield* client.ToolDetails({ id: 'drill' }, { atLeast });
			expect(yield* ada.open({ id: 'drill', key })).toMatchObject({
				name: file.name,
				address: `https://files.test/open/${key}`
			});
			expect(yield* ada.open({ id: 'drill', key: `${key}x` })).toBeNull();
		})
	));

test('each refusal has a sentence for the person who chose the file', () =>
	run(
		Effect.gen(function* () {
			const { client, ada } = yield* open;
			const refused = (file: { readonly size?: number; readonly type?: string }) =>
				Effect.flip(ada.announce({ ...manual, ...file }, { commandId: crypto.randomUUID() }));
			const says = (text: string) => ({ _tag: 'Refused', text });
			expect(yield* refused({ size: 20_000_001 })).toEqual(
				says('This field takes a file of up to 20 MB.')
			);
			expect(yield* refused({ type: 'image/png' })).toEqual(
				says('This field takes application/pdf.')
			);
			yield* client.CreateTool({ id: 'drill', ...EMPTY });
			yield* client.ArchiveTool({ id: 'drill' });
			expect(yield* refused({})).toEqual(says('Ada archived this tool, so it takes no file.'));
		})
	));

test('a person without the right to change a record sends no file, and another opens none', () =>
	run(
		Effect.gen(function* () {
			const { client, ada, filesOf } = yield* open;
			const max = yield* filesOf('max');
			const kim = yield* filesOf('kim');
			const announce = { commandId: 'theirs' };
			expect(yield* Effect.flip(max.announce(manual, announce))).toEqual({
				_tag: 'Denied',
				error: expect.objectContaining({ _tag: 'NotAllowed' })
			});
			expect(yield* Effect.flip(kim.announce({ ...manual, field: 'bill' }, announce))).toEqual({
				_tag: 'Refused',
				text: 'You do not have the right to put a file here.'
			});
			const { key } = yield* ada.announce({ ...manual, field: 'bill' }, { commandId: 'one' });
			const bill = { key, name: 'bill.pdf', ...PDF };
			const { commits: atLeast } = yield* client.CreateTool({ id: 'drill', ...EMPTY, bill });
			yield* client.ToolDetails({ id: 'drill' }, { atLeast });
			expect(yield* ada.open({ id: 'drill', key })).not.toBeNull();
			expect(yield* kim.open({ id: 'drill', key })).toBeNull();
		})
	));
