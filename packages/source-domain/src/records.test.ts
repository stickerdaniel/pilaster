import * as Effect from 'effect/Effect';
import * as Fiber from 'effect/Fiber';
import * as Latch from 'effect/Latch';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import type * as Scope from 'effect/Scope';
import * as Stream from 'effect/Stream';
import { expect, test } from 'vitest';
import type { RecordSchema } from '#repo/core';
import { RecordStore, type Table, type TableShape, type Write } from './store.ts';
import {
	KeyCut,
	KeyMelted,
	KeyRing,
	openWorkshop,
	Tools,
	type PersonId
} from './testing/workshop.ts';

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

type Session = Effect.Success<ReturnType<Effect.Success<ReturnType<typeof openWorkshop>>['as']>>;

interface Receipt {
	readonly stream: string;
	readonly version: number;
}

const everything = { search: '', filters: {} } as const;
const listing = { ...everything, sort: { by: 'name', descending: false }, take: 25 } as const;
const tool = {
	name: 'Drill',
	shelfId: 'open',
	price: 40,
	supplier: 'Hartwell',
	note: null,
	secret: false
};
const namesIn = ({
	entries
}: {
	readonly entries: ReadonlyArray<{ readonly record: { readonly name?: string } }>;
}) => entries.map(({ record }) => record.name);
const tagOf = <A, E extends { readonly _tag: string }, R>(effect: Effect.Effect<A, E, R>) =>
	Effect.map(Effect.flip(effect), ({ _tag }) => _tag);

const stocked = Effect.fn(function* (store?: Layer.Layer<RecordStore>) {
	const { as } = yield* openWorkshop(store);
	const [ada, bo, gil] = yield* Effect.all((['ada', 'bo', 'gil'] satisfies PersonId[]).map(as));
	const { client } = ada as Session;
	yield* client.CreateShelf({ id: 'open', name: 'Wall', locked: false });
	yield* client.CreateShelf({ id: 'locked', name: 'Safe', locked: true });
	yield* client.CreateTool({ id: 'drill', ...tool });
	yield* client.CreateTool({ id: 'saw', ...tool, name: 'Saw', shelfId: 'locked', price: 60 });
	const receipt = yield* client.CreateTool({ id: 'laser', ...tool, name: 'Laser', secret: true });
	yield* client.ToolPage({ ...listing, after: null }, { atLeast: receipt });
	const after = <A extends Receipt, E>(sent: Effect.Effect<A, E>) =>
		Effect.tap(sent, (atLeast) =>
			Effect.orDie(
				Effect.all([
					client.ToolCount(everything, { atLeast }),
					client.ToolDetails({ id: 'drill' }, { atLeast }),
					client.ToolChanges.get('drill', { atLeast })
				])
			)
		);
	return { ada, bo, gil, as, after } as {
		readonly ada: Session;
		readonly bo: Session;
		readonly gil: Session;
		readonly as: typeof as;
		readonly after: typeof after;
	};
});

test('a row the rule hides is absent from list, count, last page, search, choices and page', () =>
	run(
		Effect.gen(function* () {
			const { ada, gil, after } = yield* stocked();
			expect(namesIn(yield* ada.tools.list(listing, null))).toEqual(['Drill', 'Laser', 'Saw']);
			expect(namesIn(yield* gil.tools.list(listing, null))).toEqual(['Drill', 'Saw']);
			expect(yield* ada.tools.total(everything)).toBe(3);
			expect(yield* gil.tools.total(everything)).toBe(2);
			const hits = { ...listing, search: 'laser' };
			expect(namesIn(yield* gil.tools.list(hits, null))).toEqual([]);
			expect(yield* gil.tools.total(hits)).toBe(0);
			const secrets = { ...listing, filters: { secret: true } };
			expect(namesIn(yield* gil.tools.list(secrets, null))).toEqual([]);
			expect(yield* gil.tools.get('laser')).toEqual(Option.none());

			for (let index = 0; index < 24; index += 1)
				yield* after(ada.client.CreateTool({ id: `t${index}`, ...tool, name: `T${index}` }));
			expect(yield* ada.tools.lastPage(listing)).not.toBeNull();
			for (let index = 0; index < 2; index += 1)
				yield* after(
					ada.client.UpdateTool({ id: `t${index}`, revision: 1, changes: { secret: true } })
				);
			expect(yield* ada.tools.total(everything)).toBe(27);
			expect(yield* gil.tools.total(everything)).toBe(24);
			expect(yield* gil.tools.lastPage(listing)).toBeNull();

			const choices = (session: Session) =>
				Effect.map(
					session.tools.choices('shelfId', { search: '', values: {} }),
					({ entries, complete }) => [entries.map(({ label }) => label), complete]
				);
			expect(yield* choices(ada)).toEqual([['Safe', 'Wall'], true]);
			expect(yield* choices(gil)).toEqual([['Wall'], true]);
		})
	));

test('a name the rule of another resource hides is no label and no search hit', () =>
	run(
		Effect.gen(function* () {
			const { ada, gil } = yield* stocked();
			const found = (session: Session) =>
				Effect.map(session.tools.list({ ...listing, search: 'safe' }, null), ({ entries }) =>
					entries.map(({ record, labels }) => [record.name, labels])
				);
			expect(yield* found(ada)).toEqual([['Saw', { shelfId: 'Safe' }]]);
			expect(yield* found(gil)).toEqual([]);
			const saw = Option.getOrThrow(yield* gil.tools.get('saw'));
			expect(saw.labels).toEqual({});
		})
	));

test('without the right to a resource its names are no label, no search hit and no choice', () =>
	run(
		Effect.gen(function* () {
			const { as } = yield* stocked();
			const pia = yield* as('pia');
			const { entries } = yield* pia.tools.list(listing, null);
			expect(entries.map(({ record, labels }) => [record.name, labels])).toEqual([
				['Drill', {}],
				['Saw', {}]
			]);
			expect(yield* pia.tools.total({ ...everything, search: 'wall' })).toBe(0);
			expect(yield* pia.tools.choices('shelfId', { search: '', values: {} })).toEqual({
				entries: [],
				complete: true
			});
		})
	));

test('a call sent by hand learns nothing of a hidden row, not even that it exists', () =>
	run(
		Effect.gen(function* () {
			const { gil } = yield* stocked();
			const { client } = gil;
			const answers = (id: string) =>
				Effect.all([
					Effect.map(client.ToolDetails({ id }), String),
					tagOf(client.UpdateTool({ id, revision: 1, changes: { note: 'mine' } })),
					tagOf(client.ArchiveTool({ id })),
					tagOf(client.LendTool({ id, to: 'Gil' })),
					tagOf(client.ToolChanges.get(id)),
					tagOf(client.ToolChanges.list(id)),
					tagOf(Stream.runDrain(client.ToolChanges.watch(id))),
					tagOf(Stream.runDrain(client.ToolChanges.events(id))),
					tagOf(client.ToolLog.get(id)),
					tagOf(client.ToolLog.list(id))
				]);
			const hidden = yield* answers('laser');
			expect(hidden).toEqual([
				'null',
				...Array.from({ length: 3 }, () => 'RecordMissing'),
				...Array.from({ length: 6 }, () => 'RecordHidden')
			]);
			expect(yield* answers('nowhere')).toEqual(hidden);
			expect(yield* tagOf(client.ToolLog.get('drill'))).toBe('RecordHidden');
		})
	));

test('a hidden field leaves the server on no way', () =>
	run(
		Effect.gen(function* () {
			const { ada, gil, after } = yield* stocked();
			const { client } = gil;
			yield* after(
				ada.client.UpdateTool({
					id: 'drill',
					revision: 1,
					changes: { price: 45, supplier: 'Zoller', note: 'sharp' }
				})
			);
			const { entries } = yield* client.ToolPage({ ...listing, after: null });
			expect(entries.map(({ record }) => Object.keys(record))).toEqual(
				entries.map(() => ['id', 'name', 'shelfId', 'note', 'secret', 'revision', 'archived'])
			);
			expect(entries.map(({ withheld }) => withheld)).toEqual(
				entries.map(() => ['price', 'supplier'])
			);
			const details = yield* client.ToolDetails({ id: 'drill' });
			expect(details?.history[0]?.changes).toEqual([
				{ field: 'note', before: null, after: 'sharp' }
			]);
			const conflict = yield* Effect.flip(
				client.UpdateTool({ id: 'drill', revision: 1, changes: { note: 'blunt' } })
			);
			const watched = yield* client.ToolChanges.watch('drill').pipe(
				Stream.take(1),
				Stream.runCollect
			);
			expect(watched.map(({ state }) => state)).toEqual([2]);
			const lines = yield* client.ToolChanges.list('drill');
			const told = JSON.stringify([entries, details, conflict, watched, lines]);
			expect(told).not.toMatch(/Hartwell|Zoller/);
			const values: unknown[] = [];
			JSON.parse(told, (_, value: unknown) => values.push(value));
			expect(values).toContain('sharp');
			expect(values).not.toContain(40);
			expect(values).not.toContain(45);

			const refused = [
				client.ToolPage({ ...listing, sort: { by: 'price', descending: false }, after: null }),
				client.ToolPage({ ...listing, filters: { price: 45 }, after: null }),
				client.ToolCount({ ...everything, filters: { price: 45 } }),
				client.ToolLastPage({ ...listing, sort: { by: 'price', descending: true } })
			];
			for (const call of refused)
				expect(yield* Effect.flip(Effect.asVoid<unknown, unknown, never>(call))).toMatchObject({
					_tag: 'FieldUnseen',
					field: 'price'
				});
			expect(yield* client.ToolCount({ ...everything, search: 'zoller' })).toBe(0);
			expect(yield* ada.client.ToolCount({ ...everything, search: 'zoller' })).toBe(1);
			expect(
				yield* Effect.flip(
					client.UpdateTool({ id: 'drill', revision: 2, changes: { supplier: 'Zoller' } })
				)
			).toMatchObject({ _tag: 'FieldClosed', field: 'supplier' });
		})
	));

test('the history holds no value from a time when the reader could not open the record', () =>
	run(
		Effect.gen(function* () {
			const { ada, gil, after } = yield* stocked();
			const change = (revision: number, changes: object) =>
				after(ada.client.UpdateTool({ id: 'laser', revision, changes }));
			yield* change(1, { note: 'costs a fortune' });
			yield* change(2, { note: 'on loan', secret: false });
			yield* change(3, { note: 'back again' });
			const changesFor = (session: Session) =>
				Effect.map(session.tools.get('laser'), (found) =>
					Option.getOrThrow(found).history.map(({ title, changes }) => [title, changes])
				);
			expect(yield* changesFor(gil)).toEqual([
				['Updated', [{ field: 'note', before: 'on loan', after: 'back again' }]],
				['Updated', []],
				['Updated', []],
				['Created', []]
			]);
			expect(JSON.stringify(yield* changesFor(ada))).toContain('costs a fortune');
		})
	));

test('a create with an id that exists is refused and leaves the record alone', () =>
	run(
		Effect.gen(function* () {
			const { ada, gil, after } = yield* stocked();
			const again = { id: 'drill', ...tool, name: 'Mine' };
			expect(yield* tagOf(ada.client.CreateTool(again))).toBe('RecordExists');
			yield* after(ada.client.ArchiveTool({ id: 'drill' }));
			expect(yield* tagOf(ada.client.CreateTool(again))).toBe('RecordExists');
			expect(Option.getOrThrow(yield* ada.tools.get('drill')).record.name).toBe('Drill');
			for (const id of ['drill', 'laser', 'new'])
				expect(
					yield* tagOf(gil.client.CreateTool({ ...again, id, price: null, supplier: '' }))
				).toBe('FieldClosed');
		})
	));

test('a change cannot open the field that it changes', () =>
	run(
		Effect.gen(function* () {
			const { ada } = yield* stocked();
			const change = (revision: number, changes: object) =>
				ada.client.UpdateTool({ id: 'drill', revision, changes });
			yield* change(1, { note: 'sharp' });
			yield* ada.client.LendTool({ id: 'drill', to: 'the museum' });
			expect(yield* Effect.flip(change(3, { note: 'mine again' }))).toMatchObject({
				_tag: 'FieldClosed',
				field: 'note'
			});
			yield* change(3, { price: 41 });
		})
	));

test('nobody saves a record that they could not open afterwards', () =>
	run(
		Effect.gen(function* () {
			const { gil } = yield* stocked();
			const hides = { id: 'drill', revision: 1, changes: { secret: true } };
			expect(yield* Effect.flip(gil.client.UpdateTool(hides))).toMatchObject({
				_tag: 'RecordOutOfSight',
				fields: ['secret']
			});
			const mine = { id: 'mine', name: 'Mine', locked: true };
			expect(yield* Effect.flip(gil.client.CreateShelf(mine))).toMatchObject({
				_tag: 'RecordOutOfSight',
				fields: ['locked', 'name']
			});
			yield* gil.client.CreateShelf({ ...mine, name: 'Lobby' });
			expect(yield* gil.tools.total(everything)).toBe(2);
		})
	));

test('of two changes of one field the second is refused with the first, other fields join', () =>
	run(
		Effect.gen(function* () {
			const { ada, bo, after } = yield* stocked();
			const change = (session: Session, revision: number, changes: object) =>
				after(session.client.UpdateTool({ id: 'drill', revision, changes }));
			yield* change(ada, 1, { price: 50 });
			yield* change(bo, 1, { note: 'sharp' });
			const conflict = yield* Effect.flip(change(bo, 1, { price: 30, name: 'Driller' }));
			expect(conflict).toMatchObject({
				_tag: 'ChangedMeanwhile',
				record: { price: 50, note: 'sharp', revision: 3 },
				changes: [{ field: 'price', by: 'Ada', revision: 2 }]
			});
			yield* change(bo, 1, { price: 50 });
			const { reply } = yield* change(bo, 3, { price: 30 });
			expect(reply).toEqual({ record: { id: 'drill', price: 30, revision: 4 } });
			const { record, history } = Option.getOrThrow(yield* ada.tools.get('drill'));
			expect(record).toMatchObject({ price: 30, note: 'sharp', name: 'Drill', revision: 4 });
			expect(history.map(({ title, person, changes }) => [title, person, changes])).toEqual([
				['Updated', 'Bo', [{ field: 'price', before: 50, after: 30 }]],
				['Updated', 'Bo', [{ field: 'note', before: null, after: 'sharp' }]],
				['Updated', 'Ada', [{ field: 'price', before: 40, after: 50 }]],
				['Created', 'Ada', []]
			]);
		})
	));

test('an archived record leaves the list, stays under the filter and takes no change', () =>
	run(
		Effect.gen(function* () {
			const { ada, bo, after } = yield* stocked();
			yield* after(ada.client.ArchiveTool({ id: 'drill' }));
			expect(namesIn(yield* ada.tools.list(listing, null))).toEqual(['Laser', 'Saw']);
			expect(yield* ada.tools.total(everything)).toBe(2);
			const archived = { ...listing, filters: { archived: true } };
			const { entries } = yield* ada.tools.list(archived, null);
			expect(entries).toMatchObject([
				{
					record: { name: 'Drill', archived: true },
					available: { Edit: { _tag: 'Absent' }, Archive: { _tag: 'Absent' } }
				}
			]);
			const late = { id: 'drill', revision: 1, changes: { price: 1 } };
			for (const call of [
				bo.client.UpdateTool(late),
				bo.client.ArchiveTool({ id: 'drill' }),
				bo.client.LendTool({ id: 'drill', to: 'Bo' })
			])
				expect(yield* Effect.flip(Effect.asVoid<unknown, unknown, never>(call))).toMatchObject({
					_tag: 'RecordArchived',
					by: 'Ada'
				});
		})
	));

test('an own command joins rule, revision, history and availability, with its reason from one place', () =>
	run(
		Effect.gen(function* () {
			const { ada, bo, gil, after } = yield* stocked();
			yield* after(gil.client.LendTool({ id: 'drill', to: 'Mia' }));
			const lent = Option.getOrThrow(yield* bo.tools.get('drill'));
			expect(lent.record).toMatchObject({ note: 'lent to Mia by Gil', revision: 2 });
			expect(lent.history[0]).toMatchObject({
				title: 'Lent',
				person: 'Gil',
				changes: [{ field: 'note', before: null, after: 'lent to Mia by Gil' }]
			});
			yield* after(
				ada.client.UpdateTool({ id: 'drill', revision: 2, changes: { note: 'broken' } })
			);
			const broken = Option.getOrThrow(yield* bo.tools.get('drill'));
			expect(broken.available.Lend).toMatchObject({
				_tag: 'Blocked',
				reason: { _tag: 'NothingToLend' }
			});
			expect(yield* tagOf(bo.client.LendTool({ id: 'drill', to: 'Bo' }))).toBe('NothingToLend');

			yield* after(ada.client.ArchiveTool({ id: 'drill' }));
			const archived = Option.getOrThrow(yield* bo.tools.get('drill'));
			expect(archived.available).toMatchObject({
				Restore: { _tag: 'Open' },
				Lend: { _tag: 'Absent' }
			});
			yield* after(bo.client.RestoreTool({ id: 'drill' }));
			expect(namesIn(yield* bo.tools.list(listing, null))).toContain('Drill');
			expect(Tools.actions.map(({ actionName }) => actionName)).toEqual([
				'Lend',
				'Restore',
				'Archive'
			]);
		})
	));

const recording = () => {
	const kept: Array<Write<unknown>> = [];
	const gate = Latch.makeUnsafe(true);
	const layer = Layer.effect(
		RecordStore,
		Effect.map(RecordStore, (store) => ({
			table: <S extends RecordSchema>(shape: TableShape<S>) =>
				Effect.map(store.table(shape), (table): Table<S['Type']> => ({
					...table,
					write: (writes) =>
						Effect.gen(function* () {
							yield* Latch.await(gate);
							kept.push(...writes);
							yield* table.write(writes);
							yield* table.write(writes);
						})
				}))
		}))
	).pipe(Layer.provide(RecordStore.layerMemory));
	return { kept, gate, layer };
};

test('a write that comes twice, a replay from the start and a late projection show no wrong row', () =>
	run(
		Effect.gen(function* () {
			const { kept, gate, layer } = recording();
			const { context, as } = yield* openWorkshop(layer);
			const ada = yield* as('ada');
			yield* ada.client.CreateTool({ id: 'drill', ...tool });
			yield* ada.client.UpdateTool({ id: 'drill', revision: 1, changes: { price: 50 } });
			yield* ada.client.ArchiveTool({ id: 'drill' });
			yield* ada.client.CreateTool({ id: 'saw', ...tool, name: 'Saw' });
			const all = { ...listing, filters: { archived: true } };
			const { run: send } = ada.tools;
			yield* Latch.close(gate);
			yield* send(
				Tools.update,
				{ id: 'saw', revision: 1, changes: { price: 70 } },
				{ commandId: 'late' }
			);
			const waiting = yield* Effect.forkScoped(ada.tools.list(listing, null));
			yield* Effect.sleep('50 millis');
			expect(waiting.pollUnsafe()).toBeUndefined();
			yield* Latch.open(gate);
			const { entries } = yield* Fiber.join(waiting);
			expect(entries.map(({ record }) => [record.id, record.price])).toEqual([['saw', 70]]);

			const table = yield* Effect.provide(
				Effect.flatMap(RecordStore, (store) =>
					store.table({ name: 'Tools', schema: Tools.schema, search: [], filters: [], sorts: [] })
				),
				context
			);
			const before = [yield* ada.tools.list(listing, null), yield* ada.tools.list(all, null)];
			for (const write of kept.slice()) {
				yield* table.write([write as never]);
				expect([yield* ada.tools.list(listing, null), yield* ada.tools.list(all, null)]).toEqual(
					before
				);
			}
			expect(yield* ada.tools.total(everything)).toBe(1);
		})
	));

test('an open record follows every change that its reader may see, and ends when it is hidden', () =>
	run(
		Effect.gen(function* () {
			const { ada, gil } = yield* stocked();
			const { watch } = gil.tools;
			if (!watch) throw new Error('nothing to watch');
			const known = Option.getOrThrow(yield* gil.tools.get('drill'));
			const seen: Array<string | null> = [];
			const isAt = (count: number) =>
				Effect.sleep('5 millis').pipe(Effect.repeat({ while: () => seen.length < count }));
			yield* watch('drill', known).pipe(
				Stream.runForEach((found) =>
					Effect.sync(() => seen.push(Option.getOrNull(found)?.record.note ?? null))
				),
				Effect.forkScoped
			);
			yield* Effect.sleep('50 millis');
			expect(seen).toEqual([]);
			yield* ada.client.UpdateTool({ id: 'drill', revision: 1, changes: { note: 'sharp' } });
			yield* isAt(1);
			expect(seen).toEqual(['sharp']);
			yield* ada.client.UpdateTool({ id: 'drill', revision: 2, changes: { secret: true } });
			yield* isAt(2);
			expect(seen.slice(1).every((note) => note === null)).toBe(true);
		})
	));

test('an aggregate written by hand gives the same resource, with many records in one stream', () =>
	run(
		Effect.gen(function* () {
			const { context, as } = yield* openWorkshop();
			const by = { id: 'ada', name: 'Ada' };
			const front = { id: 'front', label: 'Front door', spare: false };
			const spare = { id: 'spare', label: 'Spare', spare: true };
			const old = { id: 'old', label: 'Old gate', spare: false };
			const found = { id: 'found', label: 'Found again', spare: false };
			yield* Effect.flatMap(KeyRing, (ring) =>
				ring.import(
					'ring',
					[
						...[front, spare, old].map((made) => new KeyCut({ made, by })),
						new KeyMelted({ made: old, by }),
						new KeyMelted({ made: { ...found, spare: true }, by }),
						new KeyCut({ made: found, by })
					],
					{ commandId: 'seed' }
				)
			).pipe(Effect.provide(context));
			const ada = yield* as('ada');
			const gil = yield* as('gil');
			const sorted = { ...everything, sort: { by: 'label', descending: false }, take: 25 } as const;
			const labels = (session: Session) =>
				Effect.map(session.keys.list(sorted, null), ({ entries }) =>
					entries.map(({ record }) => record.label)
				);
			yield* labels(ada).pipe(
				Effect.delay('5 millis'),
				Effect.repeat({ until: (found) => found.length === 3 }),
				Effect.timeout('5 seconds')
			);
			expect(yield* labels(gil)).toEqual(['Found again', 'Front door']);
			expect(yield* gil.keys.get('spare')).toEqual(Option.none());
			const melted = Option.getOrThrow(yield* gil.keys.get('old'));
			expect(melted).toMatchObject({
				removed: true,
				history: [
					{ title: 'Melted', message: 'Melted down', person: 'Ada' },
					{ title: 'Cut', message: null }
				]
			});
			const messagesFor = (session: Session) =>
				Effect.map(session.keys.get('found'), (key) =>
					Option.getOrThrow(key).history.map(({ title, message }) => [title, message])
				);
			expect(yield* messagesFor(ada)).toEqual([
				['Cut', null],
				['Melted', 'Melted down']
			]);
			expect(yield* messagesFor(gil)).toEqual([
				['Cut', null],
				['Melted', null]
			]);
		})
	));

test('a person without the right gets no answer from any part', () =>
	run(
		Effect.gen(function* () {
			const { as } = yield* stocked();
			const { client } = yield* as('kim');
			for (const call of [
				client.ToolPage({ ...listing, after: null }),
				client.ToolCount(everything),
				client.ToolLastPage(listing),
				client.ToolDetails({ id: 'drill' }),
				client.ToolActions({}),
				client.ToolChoices({ field: 'shelfId', search: '' }),
				client.ToolChanges.get('drill'),
				client.CreateTool({ id: 'new', ...tool }),
				client.ArchiveTool({ id: 'drill' })
			])
				expect(yield* Effect.flip(Effect.asVoid<unknown, unknown, never>(call))).toMatchObject({
					_tag: 'NotAllowed'
				});
		})
	));
