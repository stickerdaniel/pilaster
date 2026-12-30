import * as Clock from 'effect/Clock';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import type * as Scope from 'effect/Scope';
import { expect, test } from 'vitest';
import { eventually } from '../testing/erasing.ts';
import { makeTime } from '../testing/time.ts';
import {
	EMPTY,
	hostAt,
	keyIn,
	makeBucket,
	NOTHING,
	openTools,
	PDF,
	pictured,
	requested,
	type OpenTools
} from '../testing/tools.ts';

const HOUR = 3_600_000;
const HALF_AN_HOUR = HOUR / 2;

const begin = Effect.gen(function* () {
	const { clock, jump: ahead } = yield* makeTime;
	const { files, store } = makeBucket();
	const slow = { behind: 0 };
	const now = () => clock.currentTimeMillisUnsafe() - slow.behind;
	const late: Clock.Clock = {
		...clock,
		currentTimeMillisUnsafe: now,
		currentTimeMillis: Effect.sync(now)
	};
	const { layer, idle } = hostAt(now);
	const host = Layer.succeedContext(
		yield* Layer.build(Layer.provideMerge(layer, Layer.succeed(Clock.Clock, late)))
	);
	const settled = Effect.sleep('50 millis').pipe(
		Effect.andThen(eventually(idle, (isIdle) => isIdle)),
		Effect.provideService(Clock.Clock, clock)
	);
	const jump = Effect.fn(function* (...by: Parameters<typeof ahead>) {
		yield* settled;
		yield* ahead(...by);
		yield* settled;
	});
	const open = () => openTools({ files: store, host, clock: late });
	const kept = Effect.fn(function* (...given: Parameters<typeof requested>) {
		const file = yield* requested(...given);
		files.add(file.key);
		return file;
	});
	const gone = (key: string) =>
		eventually(
			Effect.sync(() => files.has(key)),
			(isThere) => !isThere
		);
	const after = Effect.fn(function* ({ ada }: OpenTools, hours: number) {
		const { key } = yield* kept(ada, `clock-${crypto.randomUUID()}`);
		for (let hour = 0; hour < hours; hour += 13) yield* jump('13 hours');
		yield* gone(key);
	});
	return { after, files, gone, jump, kept, late, open, slow };
});
type Begun = Effect.Success<typeof begin>;

const run = <A, E>(scenario: (begun: Begun) => Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(
		Effect.scoped(
			Effect.flatMap(begin, (begun) =>
				Effect.provideService(scenario(begun), Clock.Clock, begun.late)
			)
		)
	);

test.concurrent.for([0, HALF_AN_HOUR])(
	'the file of a form that somebody left is gone a day later, with a clock that is %i ms behind',
	(behind) =>
		run(({ files, jump, kept, gone, open, slow }) =>
			Effect.gen(function* () {
				const { ada } = yield* open();
				const never = yield* kept(ada, 'new');
				const manual = yield* kept(ada, 'drill');
				const left = yield* kept(ada, 'drill', 'gallery.file');
				yield* ada.CreateTool({ id: 'drill', ...EMPTY, manual });
				slow.behind = behind;
				yield* jump('24 hours');
				expect([...files]).toEqual([never.key, manual.key, left.key]);
				yield* jump('110 minutes');
				yield* gone(never.key);
				yield* gone(left.key);
				expect([...files]).toEqual([manual.key]);
			})
		)
);

test.concurrent('a file stays 60 hours later, whichever way the record came to name it', () =>
	run(({ after, files, kept, open }) =>
		Effect.gen(function* () {
			const tools = yield* open();
			const { ada, here, ToolRecord } = tools;
			const saved = yield* kept(ada, 'saved');
			yield* ada.CreateTool({ id: 'saved', ...EMPTY, manual: saved });
			const handed = yield* kept(ada, 'handed');
			const part = yield* kept(ada, 'handed', 'gallery.file');
			yield* ada.CreateTool({ id: 'handed', ...EMPTY });
			yield* ada.HandTool({ id: 'handed', paper: handed });
			const added = [{ id: 'p1', about: 'Front', file: part }];
			const gallery = { ...NOTHING, added, order: ['p1'] };
			yield* ada.UpdateTool({ id: 'handed', revision: 2, changes: { gallery } });
			const imported = { key: keyIn('imported', 'x'), name: 'x.pdf', ...PDF };
			files.add(imported.key);
			const records = yield* here(ToolRecord);
			const record = {
				id: 'imported',
				...EMPTY,
				isHidden: false,
				manual: imported,
				revision: 1,
				archived: false
			};
			const by = { id: 'script', name: 'Script' };
			yield* here(
				records.import('imported', [new ToolRecord.Created({ record, by })], {
					commandId: 'import',
					expectedVersion: 0
				})
			);
			yield* ada.UpdateTool({ id: 'imported', revision: 1, changes: { name: 'Another name' } });
			yield* ada.ArchiveTool({ id: 'saved' });
			yield* after(tools, 60);
			expect([...files]).toEqual([saved.key, handed.key, part.key, imported.key]);
		})
	)
);

test.concurrent.for(['replaced', 'removed', 'part', 'handed'] as const)(
	'a file that the record names no more stays a day and is gone after it: %s',
	(way) =>
		run(({ files, gone, jump, kept, open }) =>
			Effect.gen(function* () {
				const { ada } = yield* open();
				const manual = yield* kept(ada, 'drill');
				const file = yield* kept(ada, 'drill', 'gallery.file');
				const gallery = [{ id: 'p1', about: 'Front', file }];
				yield* ada.CreateTool({ id: 'drill', ...EMPTY, manual, gallery });
				yield* jump('30 hours');
				const next = yield* kept(ada, 'drill');
				const save = (changes: Parameters<typeof ada.UpdateTool>[0]['changes']) =>
					ada.UpdateTool({ id: 'drill', revision: 1, changes });
				if (way === 'replaced') yield* save({ manual: next });
				if (way === 'removed') yield* save({ manual: null });
				if (way === 'part') yield* save({ gallery: { ...NOTHING, removed: ['p1'] } });
				if (way === 'handed') yield* ada.HandTool({ id: 'drill', paper: null });
				const dropped = way === 'part' ? file : manual;
				yield* jump('23 hours');
				expect(files.has(dropped.key)).toBe(true);
				yield* jump('3 hours');
				yield* gone(dropped.key);
				const other = way === 'part' ? manual : file;
				expect(files.has(other.key)).toBe(true);
			})
		)
);

test.concurrent('a small copy goes with its picture, saved or not', () =>
	run(({ files, gone, jump, open }) =>
		Effect.gen(function* () {
			const { ada } = yield* open();
			const both = (key: string) => [key, `${key}.small`];
			const photo = yield* pictured(ada, 'drill');
			const never = yield* pictured(ada, 'drill');
			for (const key of [photo.key, never.key].flatMap(both)) files.add(key);
			yield* ada.CreateTool({ id: 'drill', ...EMPTY, photo });
			yield* jump('26 hours');
			for (const key of both(never.key)) yield* gone(key);
			expect([...files]).toEqual(both(photo.key));
			yield* ada.UpdateTool({ id: 'drill', revision: 1, changes: { photo: null } });
			yield* jump('23 hours');
			expect([...files]).toEqual(both(photo.key));
			yield* jump('3 hours');
			for (const key of both(photo.key)) yield* gone(key);
		})
	)
);

test.concurrent(
	'a picture taken out of a part goes a day after the save, with its small copy',
	() =>
		run(({ files, gone, jump, open }) =>
			Effect.gen(function* () {
				const { ada } = yield* open();
				const both = (key: string) => [key, `${key}.small`];
				const [front, back] = [
					yield* pictured(ada, 'drill', 'views.photo'),
					yield* pictured(ada, 'drill', 'views.photo')
				];
				for (const key of [front.key, back.key].flatMap(both)) files.add(key);
				const views = [
					{ id: 'front', from: 'front', photo: front },
					{ id: 'back', from: 'back', photo: back }
				];
				yield* ada.CreateTool({ id: 'drill', ...EMPTY, views });
				yield* jump('48 hours');
				expect([...files]).toEqual([front.key, back.key].flatMap(both));
				const changes = { views: { ...NOTHING, removed: ['front'], order: ['back'] } };
				yield* ada.UpdateTool({ id: 'drill', revision: 1, changes });
				yield* jump('23 hours');
				expect([...files]).toEqual([front.key, back.key].flatMap(both));
				yield* jump('3 hours');
				for (const key of both(front.key)) yield* gone(key);
				expect([...files]).toEqual(both(back.key));
			})
		)
);

test.concurrent('each file has a day of its own, whatever else the record does', () =>
	run(({ files, gone, jump, kept, open }) =>
		Effect.gen(function* () {
			const { ada } = yield* open();
			const manual = yield* kept(ada, 'drill');
			yield* ada.CreateTool({ id: 'drill', ...EMPTY, manual });
			const left = yield* kept(ada, 'drill', 'gallery.file');
			yield* jump('20 hours');
			yield* ada.UpdateTool({ id: 'drill', revision: 1, changes: { manual: null } });
			yield* jump('6 hours');
			yield* gone(left.key);
			expect([...files]).toEqual([manual.key]);
			yield* jump('16 hours');
			yield* ada.UpdateTool({ id: 'drill', revision: 2, changes: { name: 'Saw' } });
			expect([...files]).toEqual([manual.key]);
			yield* jump('4 hours');
			yield* gone(manual.key);
		})
	)
);

test.concurrent('a file named again within the day stays, and one named later is refused', () =>
	run(({ after, files, gone, jump, kept, open }) =>
		Effect.gen(function* () {
			const tools = yield* open();
			const { ada } = tools;
			const manual = yield* kept(ada, 'drill');
			yield* ada.CreateTool({ id: 'drill', ...EMPTY, manual });
			yield* ada.UpdateTool({ id: 'drill', revision: 1, changes: { manual: null } });
			yield* jump('20 hours');
			yield* ada.UpdateTool({ id: 'drill', revision: 2, changes: { manual } });
			yield* after(tools, 60);
			expect([...files]).toEqual([manual.key]);
			yield* ada.UpdateTool({ id: 'drill', revision: 3, changes: { manual: null } });
			yield* jump('26 hours');
			yield* gone(manual.key);
			const again = ada.UpdateTool({ id: 'drill', revision: 4, changes: { manual } });
			expect(yield* Effect.flip(again)).toMatchObject({ _tag: 'FileRefused', field: 'manual' });
		})
	)
);

test.concurrent('a key outside of the folder of the record is neither opened nor removed', () =>
	run(({ after, files, open }) =>
		Effect.gen(function* () {
			const tools = yield* open();
			const { ada, here, ToolRecord } = tools;
			const foreign = { key: 'Tool/other/x', name: 'x.pdf', ...PDF };
			files.add(foreign.key);
			const records = yield* here(ToolRecord);
			const record = { id: 'drill', ...EMPTY, isHidden: false, manual: foreign };
			const by = { id: 'script', name: 'Script' };
			const created = new ToolRecord.Created({
				record: { ...record, revision: 1, archived: false },
				by
			});
			yield* here(records.import('drill', [created], { commandId: 'import', expectedVersion: 0 }));
			const details = ada.ToolDetails({ id: 'drill' });
			yield* eventually(details, (found) => found?.record.manual?.key === foreign.key);
			expect(yield* ada.ToolFile({ id: 'drill', key: foreign.key })).toBeNull();
			yield* ada.UpdateTool({ id: 'drill', revision: 1, changes: { manual: null } });
			yield* after(tools, 60);
			expect([...files]).toEqual([foreign.key]);
		})
	)
);

test.concurrent('a file that was taken off comes back until the server has deleted it', () =>
	run(({ gone, jump, kept, open }) =>
		Effect.gen(function* () {
			const tools = yield* open();
			const { ada } = tools;
			const kim = yield* tools.as('kim');
			const manual = yield* kept(ada, 'drill');
			const bill = yield* kept(ada, 'drill', 'bill');
			const front = yield* kept(ada, 'drill', 'gallery.file', 'Front.png');
			const gallery = [{ id: 'p1', about: 'Front', file: front }];
			yield* ada.CreateTool({ id: 'drill', ...EMPTY, manual, bill, gallery });
			const off = { ...NOTHING, changed: { p1: { file: null } }, order: ['p1'] };
			const { commits: atLeast } = yield* ada.UpdateTool({
				id: 'drill',
				revision: 1,
				changes: { manual: null, bill: null, gallery: off }
			});
			const read = (client: typeof ada) =>
				client.ToolDetails({ id: 'drill', past: 1 }, { atLeast });
			const yesterday = yield* read(ada);
			expect(yesterday?.past?.values).toMatchObject({ manual, bill, gallery });
			expect(yesterday?.past?.stays).toEqual([]);
			const hidden = yield* read(kim);
			expect(hidden?.past?.stays).toContainEqual({ field: 'bill', why: 'closed' });
			expect(JSON.stringify(hidden)).not.toContain(bill.key);

			yield* ada.UpdateTool({ id: 'drill', revision: 2, changes: { manual } });
			yield* jump('26 hours');
			yield* gone(bill.key);
			yield* gone(front.key);
			const later = yield* eventually(read(ada), (found) => (found?.past?.stays.length ?? 0) === 2);
			expect(later?.past?.values).toMatchObject({
				manual,
				gallery: [{ id: 'p1', about: 'Front', file: null }]
			});
			expect(later?.past?.values).not.toHaveProperty('bill');
			expect(later?.past?.stays).toEqual([
				{ field: 'bill', why: 'gone', name: bill.name },
				{ field: 'gallery.p1.file', part: 'Front', why: 'gone', name: 'Front.png' }
			]);
		})
	)
);
