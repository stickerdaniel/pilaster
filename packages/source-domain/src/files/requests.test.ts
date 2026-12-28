import * as Clock from 'effect/Clock';
import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Result from 'effect/Result';
import type * as Scope from 'effect/Scope';
import { expect, test } from 'vitest';
import { LISTING } from '../testing/erasing.ts';
import { makeTime } from '../testing/time.ts';
import {
	EMPTY,
	keyIn,
	makeBucket,
	NOTHING,
	openTools,
	PDF,
	PNG,
	requested,
	type OpenTools
} from '../testing/tools.ts';

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));
const failing = <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.flip(effect);
const FORGOTTEN = { _tag: 'FileRefused', text: expect.stringContaining('Upload this file again') };

class Time extends Context.Service<Time, Effect.Success<typeof makeTime>>()('Test/Time') {}
const inTime = <A, E, R>(scenario: Effect.Effect<A, E, R>) =>
	Effect.flatMap(makeTime, (time) =>
		scenario.pipe(Effect.provideService(Clock.Clock, time.clock), Effect.provideService(Time, time))
	);

const open = Effect.suspend(() => {
	const { store, opened } = makeBucket();
	return Effect.map(openTools({ files: store }), (tools) => ({ ...tools, opened }));
});
const keep = Effect.fn(function* ({ ada }: OpenTools, id = 'drill') {
	const manual = yield* requested(ada, id);
	const { commits } = yield* ada.CreateTool({ id, ...EMPTY, manual });
	return { manual, atLeast: commits };
});

test('a file is announced, saved on a new record and opened', () =>
	run(
		Effect.gen(function* () {
			const { ada } = yield* open;
			const manual = yield* requested(ada, 'drill');
			expect(manual.key).toMatch(/^Tool\/drill\/[0-9a-f-]{36}$/);
			const upload = yield* ada.ToolUpload({ id: 'drill', key: manual.key });
			expect(upload).toEqual({
				address: `https://files.test/upload/${manual.key}`,
				headers: { 'content-type': PDF.type }
			});
			const { commits: atLeast } = yield* ada.CreateTool({ id: 'drill', ...EMPTY, manual });
			const found = yield* ada.ToolDetails({ id: 'drill' }, { atLeast });
			expect(found?.record.manual).toEqual(manual);
			expect(yield* ada.ToolFile({ id: 'drill', key: manual.key })).toEqual({
				...PDF,
				name: manual.name,
				address: `https://files.test/open/${manual.key}`
			});
		})
	));

test('the field refuses one byte too many, another type and an id without room for a key', () =>
	run(
		Effect.gen(function* () {
			const { ada } = yield* open;
			const ask = { id: 'drill', field: 'manual', ...PDF } as const;
			const textOf = (asked: Parameters<typeof ada.RequestToolFile>[0]) =>
				Effect.map(failing(ada.RequestToolFile(asked)), (failure) => failure);
			yield* ada.RequestToolFile({ ...ask, size: 20_000_000 });
			expect(yield* textOf({ ...ask, size: 20_000_001 })).toMatchObject({
				_tag: 'FileRefused',
				field: 'manual',
				text: 'This field takes a file of up to 20 MB.'
			});
			expect(yield* textOf({ ...ask, type: 'image/png' })).toMatchObject({
				text: 'This field takes application/pdf.'
			});
			expect(yield* textOf({ ...ask, field: 'gallery.file' })).toMatchObject({
				text: 'This field takes image/*.'
			});
			expect(yield* textOf({ ...ask, field: 'bill', type: 'no type' })).toMatchObject({
				_tag: 'FileRefused',
				field: 'bill'
			});
			yield* ada.RequestToolFile({ ...ask, id: 'a'.repeat(640) });
			expect(yield* textOf({ ...ask, id: 'a'.repeat(700) })).toMatchObject({
				text: expect.stringContaining('is too long for a file')
			});
		})
	));

test('a save takes no key of another record, another field or nobody, and no other size', () =>
	run(
		Effect.gen(function* () {
			const tools = yield* open;
			const { ada } = tools;
			const { manual: foreign } = yield* keep(tools, 'saw');
			const bill = yield* requested(ada, 'drill', 'bill');
			const manual = yield* requested(ada, 'drill');
			const nobody = { key: keyIn('drill', 'x'), name: 'x.pdf', ...PDF };
			const strays = [foreign, bill, nobody, { ...manual, size: 1 }, { ...manual, type: 'a/b' }];
			for (const stray of strays)
				expect(
					yield* failing(ada.CreateTool({ id: 'drill', ...EMPTY, manual: stray }))
				).toMatchObject({ ...FORGOTTEN, field: 'manual' });

			yield* ada.CreateTool({ id: 'drill', ...EMPTY });
			const shot = { id: 'p1', about: 'Front', file: manual };
			for (const stray of strays) {
				const save = { id: 'drill', revision: 1, changes: { manual: stray } };
				expect(yield* failing(ada.UpdateTool(save))).toMatchObject(FORGOTTEN);
				expect(yield* failing(ada.HandTool({ id: 'drill', paper: stray }))).toMatchObject(
					FORGOTTEN
				);
			}
			const gallery = { ...NOTHING, added: [shot], order: ['p1'] };
			expect(
				yield* failing(ada.UpdateTool({ id: 'drill', revision: 1, changes: { gallery } }))
			).toMatchObject({ ...FORGOTTEN, field: 'gallery.file' });
			yield* ada.HandTool({ id: 'drill', paper: { ...manual, name: 'Another name.pdf' } });
		})
	));

test('a save whose answer was lost goes through again with one more change', () =>
	run(
		Effect.gen(function* () {
			const tools = yield* open;
			const { ada } = tools;
			yield* ada.CreateTool({ id: 'drill', ...EMPTY });
			const manual = yield* requested(ada, 'drill');
			yield* ada.UpdateTool({ id: 'drill', revision: 1, changes: { manual } });
			const again = { manual, name: 'Drill, blue' };
			const { commits: atLeast } = yield* ada.UpdateTool({
				id: 'drill',
				revision: 1,
				changes: again
			});
			const found = yield* ada.ToolDetails({ id: 'drill' }, { atLeast });
			expect(found?.record).toMatchObject(again);
		})
	));

test('the same announcement sent twice has one key', () =>
	run(
		Effect.gen(function* () {
			const { ada } = yield* open;
			const ask = { id: 'drill', field: 'manual', ...PDF } as const;
			const [first, second] = yield* Effect.all([
				ada.RequestToolFile(ask, { commandId: 'one' }),
				ada.RequestToolFile(ask, { commandId: 'one' })
			]);
			expect(first.reply.key).toBe(second.reply.key);
		})
	));

test('only who announced a file gets the address to send it, for two minutes', () =>
	run(
		Effect.gen(function* () {
			const { jump } = yield* Time;
			const { ada, as } = yield* open;
			const { key } = yield* requested(ada, 'drill');
			const late = { _tag: 'FileRefused', text: expect.stringContaining('no longer begin') };
			expect(yield* failing((yield* as('bo')).ToolUpload({ id: 'drill', key }))).toMatchObject(
				late
			);
			expect(yield* failing((yield* as('max')).ToolUpload({ id: 'drill', key }))).toMatchObject({
				_tag: 'NotAllowed'
			});
			expect(yield* failing(ada.ToolUpload({ id: 'saw', key }))).toMatchObject(late);
			yield* jump('110 seconds');
			yield* ada.ToolUpload({ id: 'drill', key });
			yield* jump('15 seconds');
			expect(yield* failing(ada.ToolUpload({ id: 'drill', key }))).toMatchObject(late);
		}).pipe(inTime)
	));

test('a person without the right to the field gets neither name, key nor address', () =>
	run(
		Effect.gen(function* () {
			const { ada, as, opened } = yield* open;
			const kim = yield* as('kim');
			const bill = yield* requested(ada, 'drill', 'bill', 'Zanzibar.pdf');
			const { commits: atLeast } = yield* ada.CreateTool({ id: 'drill', ...EMPTY, bill });
			yield* ada.UpdateTool({ id: 'drill', revision: 1, changes: { bill: null } });
			yield* ada.UpdateTool({ id: 'drill', revision: 2, changes: { bill } });
			const revision = 1;
			const answers = yield* Effect.all([
				kim.ToolDetails({ id: 'drill' }, { atLeast }),
				kim.ToolPage(LISTING, { atLeast }),
				kim.ToolPage({ ...LISTING, search: 'zanzibar' }),
				kim.PilasterSearch({ term: 'zanzibar', only: null }),
				Effect.result(kim.ToolCount({ search: '', filters: { bill: [{ contains: 'Zanzibar' }] } })),
				kim.ToolFile({ id: 'drill', key: bill.key }),
				Effect.result(kim.UpdateTool({ id: 'drill', revision, changes: { bill: null } })),
				Effect.result(kim.RequestToolFile({ id: 'drill', field: 'bill', ...PDF })),
				Effect.result(kim.RequestToolFile({ id: 'new', field: 'bill', ...PDF }))
			]);
			const text = JSON.stringify(answers);
			expect(text).not.toContain('Zanzibar');
			expect(text).not.toContain(bill.key);
			expect(text).not.toContain('files.test');
			expect(opened).toEqual([]);
			expect(answers[2].entries).toEqual([]);
			for (const answer of answers.slice(6)) expect(answer).toMatchObject({ _tag: 'Failure' });
			expect(answers.slice(7).map((answer) => answer)).toEqual([
				expect.objectContaining({ failure: expect.objectContaining({ field: 'bill' }) }),
				expect.objectContaining({ failure: expect.objectContaining({ field: 'bill' }) })
			]);
			expect((yield* ada.ToolPage({ ...LISTING, search: 'zanzibar' })).entries).toHaveLength(1);
			expect(yield* ada.ToolCount({ search: '', filters: { bill: [{ contains: 'zanzi' }] } })).toBe(
				1
			);
			expect(yield* ada.ToolCount({ search: '', filters: { bill: [null] } })).toBe(0);
			expect(yield* ada.ToolPage({ ...LISTING, search: PDF.type })).toMatchObject({ entries: [] });
		})
	));

test('a record that a person may not see takes no file from them and opens none', () =>
	run(
		Effect.gen(function* () {
			const { ada, as, opened } = yield* open;
			const kim = yield* as('kim');
			const manual = yield* requested(ada, 'drill');
			yield* ada.CreateTool({ id: 'drill', ...EMPTY, manual, isHidden: true });
			expect(yield* kim.ToolFile({ id: 'drill', key: manual.key })).toBeNull();
			expect(yield* failing(requested(kim, 'drill'))).toMatchObject({ _tag: 'RecordMissing' });
			expect(yield* failing(requested(yield* as('max'), 'drill'))).toMatchObject({
				_tag: 'NotAllowed'
			});
			const gil = yield* as('gil');
			expect(yield* failing(gil.ToolFile({ id: 'drill', key: manual.key }))).toMatchObject({
				_tag: 'NotAllowed'
			});
			expect(opened).toEqual([]);
			yield* ada.ArchiveTool({ id: 'drill' });
			expect(yield* failing(requested(ada, 'drill'))).toMatchObject({ _tag: 'RecordArchived' });
			expect(yield* ada.ToolFile({ id: 'drill', key: manual.key })).not.toBeNull();
		})
	));

test('a file that the record no longer names opens for nobody', () =>
	run(
		Effect.gen(function* () {
			const tools = yield* open;
			const { ada } = tools;
			const { manual } = yield* keep(tools);
			const { key } = yield* requested(ada, 'drill');
			expect(yield* ada.ToolFile({ id: 'drill', key })).toBeNull();
			yield* ada.UpdateTool({ id: 'drill', revision: 1, changes: { manual: null } });
			expect(yield* ada.ToolFile({ id: 'drill', key: manual.key })).toBeNull();
			expect(yield* ada.ToolFile({ id: 'saw', key: manual.key })).toBeNull();
		})
	));

test('a person who sends the command of the server is refused, for every id alike', () =>
	run(
		Effect.gen(function* () {
			const tools = yield* open;
			yield* keep(tools);
			for (const id of ['drill', 'nothing', ''])
				expect(yield* failing(tools.ada.SweepTool({ id }))).toMatchObject({ _tag: 'NotAllowed' });
		})
	));

test('an announced file is no entry of the history, and a read waits for it', () =>
	run(
		Effect.gen(function* () {
			const tools = yield* open;
			const { ada } = tools;
			yield* keep(tools);
			const { commits: atLeast } = yield* ada.RequestToolFile({
				id: 'drill',
				field: 'gallery.file',
				...PNG
			});
			const found = yield* ada.ToolDetails({ id: 'drill' }, { atLeast });
			expect(found?.history.map(({ title }) => title)).toEqual(['Created']);
			expect(yield* ada.ToolChanges.get('drill', { atLeast })).toBe(1);
			expect((yield* ada.ToolPage(LISTING, { atLeast })).entries).toHaveLength(1);
		})
	));

test('the history names a file and the parts that hold one', () =>
	run(
		Effect.gen(function* () {
			const tools = yield* open;
			const { ada } = tools;
			yield* keep(tools);
			const file = yield* requested(ada, 'drill', 'gallery.file', 'Front.png');
			const other = yield* requested(ada, 'drill', 'gallery.file', 'Back.png');
			const added = [{ id: 'p1', about: 'Front', file }];
			const add = { ...NOTHING, added, order: ['p1'] };
			yield* ada.UpdateTool({ id: 'drill', revision: 1, changes: { gallery: add, manual: null } });
			const change = { ...NOTHING, changed: { p1: { file: other } }, order: ['p1'] };
			const { commits: atLeast } = yield* ada.UpdateTool({
				id: 'drill',
				revision: 2,
				changes: { gallery: change }
			});
			const found = yield* ada.ToolDetails({ id: 'drill' }, { atLeast });
			expect(found?.history.flatMap(({ changes }) => changes)).toEqual([
				{ field: 'gallery.p1.file', part: 'Front', before: 'Front.png', after: 'Back.png' },
				{ field: 'manual', before: 'manual.pdf', after: null },
				{ field: 'gallery.p1', part: 'Front', before: null, after: 'Front' }
			]);
		})
	));

test('Bo keeps the picture that Ada took off, and saves it again', () =>
	run(
		Effect.gen(function* () {
			const { ada, as } = yield* open;
			const bo = yield* as('bo');
			const file = yield* requested(ada, 'drill', 'gallery.file', 'Front.png');
			const front = { id: 'p1', about: 'Front', file };
			yield* ada.CreateTool({ id: 'drill', ...EMPTY, gallery: [front] });
			const gallery = { ...NOTHING, removed: ['p1'] };
			yield* ada.UpdateTool({ id: 'drill', revision: 1, changes: { gallery } });
			const words = { ...NOTHING, changed: { p1: { about: 'From the front' } }, order: ['p1'] };
			const refused = yield* Effect.result(
				bo.UpdateTool({ id: 'drill', revision: 1, changes: { gallery: words } })
			);
			expect(Result.isFailure(refused) && refused.failure).toMatchObject({
				_tag: 'ChangedMeanwhile'
			});
			const back = { ...NOTHING, added: [{ ...front, about: 'From the front' }], order: ['p1'] };
			const { commits: atLeast } = yield* bo.UpdateTool({
				id: 'drill',
				revision: 2,
				changes: { gallery: back }
			});
			expect(yield* bo.ToolFile({ id: 'drill', key: file.key }, { atLeast })).toMatchObject(PNG);
		})
	));
