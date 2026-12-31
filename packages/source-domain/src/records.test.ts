import * as Domain from '@alchemy.run/domain';
import * as Cause from 'effect/Cause';
import * as Effect from 'effect/Effect';
import * as Fiber from 'effect/Fiber';
import * as Latch from 'effect/Latch';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import * as References from 'effect/References';
import * as Schema from 'effect/Schema';
import type * as Scope from 'effect/Scope';
import * as Stream from 'effect/Stream';
import { expect, test } from 'vitest';
import * as Admin from '#repo/core/internal';
import { countedBy, type RecordSchema } from '#repo/core/internal';
import { RecordStore, type Table, type TableShape, type Write } from './store.ts';
import { receiptsOf } from './testing/receipts.ts';
import {
	Asker,
	guardsLive,
	KeyCut,
	KeyMelted,
	KeyRing,
	KeyRules,
	Crates,
	Keys,
	LabelKey,
	MayBorrow,
	openWorkshop,
	People,
	planRule,
	Records,
	shelfNameRule,
	Stock,
	Tools,
	ToolsPerShelf,
	type PersonId
} from './testing/workshop.ts';

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

type Session = Effect.Success<ReturnType<Effect.Success<ReturnType<typeof openWorkshop>>['as']>>;

interface Receipt {
	readonly commits: ReadonlyArray<{ readonly stream: string; readonly version: number }>;
}

const everything = { search: '', filters: {} } as const;
const listing = { ...everything, sort: { by: 'name', descending: false }, take: 25 } as const;
const wall = { id: 'open', name: 'Wall', locked: false };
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
	const atLeast = receiptsOf(
		yield* Effect.all([
			client.CreateShelf(wall),
			client.CreateShelf({ id: 'locked', name: 'Safe', locked: true }),
			client.CreateTool({ id: 'drill', ...tool }),
			client.CreateTool({ id: 'saw', ...tool, name: 'Saw', shelfId: 'locked', price: 60 }),
			client.CreateTool({ id: 'laser', ...tool, name: 'Laser', secret: true })
		])
	);
	yield* client.ToolPage({ ...listing, after: null }, { atLeast });
	const after = <A extends Receipt, E>(sent: Effect.Effect<A, E>) =>
		Effect.tap(sent, ({ commits: atLeast }) =>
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

test('a tally counts the records a person sees, and names only the ones they may open', () =>
	run(
		Effect.gen(function* () {
			const { ada, gil, as } = yield* stocked();
			const byShelf = countedBy(ToolsPerShelf, Stock.startsWith);
			const wallHas = (count: number) => ({ value: 'open', label: 'Wall', count });
			expect(yield* (ada.tools.tally as NonNullable<typeof ada.tools.tally>)(byShelf)).toEqual({
				count: 3,
				before: null,
				parts: [wallHas(2), { value: 'locked', label: 'Safe', count: 1 }]
			});
			expect(yield* gil.client.ToolTally(byShelf)).toEqual({
				count: 2,
				before: null,
				parts: [{ value: 'locked', label: null, count: 1 }, wallHas(1)]
			});
			const secrets = { search: '', filters: { secret: [true] }, by: null };
			expect(yield* ada.client.ToolTally(secrets)).toEqual({ count: 1, before: null, parts: [] });
			expect(yield* gil.client.ToolTally(secrets)).toEqual({ count: 0, before: null, parts: [] });

			expect(yield* ada.client.ToolTally({ ...everything, by: 'supplier' })).toMatchObject({
				parts: [{ value: 'Hartwell', count: 3 }]
			});
			for (const hidden of [
				{ ...everything, by: 'supplier' } as const,
				{ search: '', filters: { supplier: [{ contains: 'Hartwell' }] }, by: null }
			])
				expect(yield* Effect.flip(Effect.asVoid(gil.client.ToolTally(hidden)))).toMatchObject({
					_tag: 'FieldUnseen',
					field: 'supplier'
				});
			const kim = yield* as('kim');
			expect(yield* tagOf(Effect.asVoid(kim.client.ToolTally(byShelf)))).toBe('NotAllowed');
		})
	));

test('a mistyped word is refused by its name, and nothing is read or written', () =>
	run(
		Effect.gen(function* () {
			const { ada, after } = yield* stocked();
			const { client } = ada;
			const refusal = (call: Effect.Effect<unknown, unknown>) =>
				Effect.map(Effect.flip(Effect.sandbox(call)), Cause.pretty);
			const mistyped: Record<string, typeof everything> = {
				suplier: { ...everything, filters: { suplier: ['Hartwell'] } as object },
				serch: { ...everything, serch: 'drill' } as typeof everything
			};
			for (const [word, asked] of Object.entries(mistyped))
				for (const call of [
					client.ToolPage({ ...listing, ...asked, after: null }),
					client.ToolLastPage({ ...listing, ...asked }),
					client.ToolCount(asked),
					client.ToolTally({ ...asked, by: null })
				])
					expect(yield* refusal(call)).toContain(word);

			const drill = { id: 'drill', revision: 1 };
			for (const call of [
				client.ToolDetails({ id: 'drill', colour: 'red' } as { id: string }),
				client.ToolChoices({ field: 'shelfId', search: '', colour: 'red' } as {
					field: 'shelfId';
					search: string;
				}),
				client.CreateTool({ id: 'plane', ...tool, colour: 'red' } as { id: string } & typeof tool),
				client.UpdateTool({ ...drill, changes: { colour: 'red' } as object }),
				client.UpdateTool({ ...drill, changes: { name: 'Awl' }, colour: 'red' } as typeof drill & {
					changes: { name: string };
				}),
				client.ArchiveTool({ id: 'drill', colour: 'red' } as { id: string })
			])
				expect(yield* refusal(call)).toContain('colour');
			yield* after(client.UpdateTool({ ...drill, changes: { name: 'Driller' } }));
			expect(namesIn(yield* ada.tools.list(listing, null))).toEqual(['Driller', 'Laser', 'Saw']);
		})
	));

test('a value that does not fit is refused with its place and the values that fit', () =>
	run(
		Effect.gen(function* () {
			const { client } = (yield* stocked()).ada;
			const refusal = (call: Effect.Effect<unknown, unknown>) =>
				Effect.map(Effect.flip(Effect.sandbox(call)), (cause) => String(Cause.squash(cause)));
			expect(yield* refusal(client.ToolPage({ ...listing, take: 1 as 5, after: null }))).toBe(
				'Error: Expected 5 | 25 | 50 | 100\n  at ["input"]["take"]'
			);
			const nameless = client.CreateTool({ id: 'plane', ...tool, name: '' });
			expect(yield* refusal(nameless)).toContain('at ["input"]["name"]');
		})
	));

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
			const secrets = { ...listing, filters: { secret: [true] } };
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

test('the right to the list alone tells the number of records and nothing from one', () =>
	run(
		Effect.gen(function* () {
			const { ada, as } = yield* stocked();
			const label = yield* ada.client.CreateLabel({ id: 'l', name: 'urgent' });
			const { client } = yield* as('pia');
			expect(yield* client.LabelCount(everything, { atLeast: label })).toBe(1);
			const labels = { ...everything, sort: { by: 'id', descending: false }, take: 25 } as const;
			expect(yield* tagOf(client.LabelPage({ ...labels, after: null }))).toBe('NotAllowed');
			expect(yield* tagOf(client.LabelLastPage(labels))).toBe('NotAllowed');
			expect(yield* tagOf(client.LabelTally({ ...everything, by: null }))).toBe('NotAllowed');
			expect(yield* tagOf(client.LabelDetails({ id: 'l' }))).toBe('NotAllowed');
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
				entries.map(() => [
					'id',
					'name',
					'shelfId',
					'note',
					'secret',
					'revision',
					'archived',
					'createdAt',
					'changedAt'
				])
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
			const told = JSON.stringify([entries, details, conflict, watched]);
			expect(told).not.toMatch(/Hartwell|Zoller/);
			const values: unknown[] = [];
			JSON.parse(told, (_, value: unknown) => values.push(value));
			expect(values).toContain('sharp');
			expect(values).not.toContain(40);
			expect(values).not.toContain(45);

			const refused = [
				client.ToolPage({ ...listing, sort: { by: 'price', descending: false }, after: null }),
				client.ToolPage({
					...listing,
					filters: { supplier: [{ contains: 'Zoller' }] },
					after: null
				}),
				client.ToolCount({ ...everything, filters: { supplier: [{ contains: 'Zoller' }] } }),
				client.ToolLastPage({ ...listing, sort: { by: 'price', descending: true } })
			];
			for (const call of refused)
				expect(yield* Effect.flip(Effect.asVoid<unknown, unknown, never>(call))).toMatchObject({
					_tag: 'FieldUnseen',
					field: expect.stringMatching(/^(price|supplier)$/)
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
				[null, [{ field: 'note', before: 'on loan', after: 'back again' }]],
				[null, []],
				[null, []],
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
					yield* tagOf(gil.client.CreateTool({ ...again, id, price: null, supplier: 'Mine' }))
				).toBe('FieldClosed');
		})
	));

test('no read tells the id of a command, so nobody can repeat the command of another person', () =>
	run(
		Effect.gen(function* () {
			const { ada, gil, after } = yield* stocked();
			const { client } = gil;
			const changes = { price: 45 };
			yield* after(
				ada.client.UpdateTool({ id: 'drill', revision: 1, changes }, { commandId: 'of-ada' })
			);
			const seen = yield* client.ToolChanges.watch('drill').pipe(Stream.take(1), Stream.runCollect);
			const answers = [
				seen,
				yield* client.ToolPage({ ...listing, after: null }),
				yield* client.ToolDetails({ id: 'drill' }),
				yield* client.ToolChanges.get('drill'),
				yield* client.ToolChanges.snapshot('drill')
			];
			expect(JSON.stringify(answers)).not.toContain('of-ada');
			for (const session of [ada, gil])
				expect([
					yield* tagOf(session.client.ToolChanges.list('drill')),
					yield* tagOf(Stream.runDrain(session.client.ToolChanges.events('drill')))
				]).toEqual(['RecordHidden', 'RecordHidden']);
		})
	));

test('a new record takes the empty value of a field that is closed for its author', () =>
	run(
		Effect.gen(function* () {
			const { ada, gil, after } = yield* stocked();
			const { name, shelfId, secret } = tool;
			const mine = { name, shelfId, secret, supplier: '' };
			yield* after(gil.client.CreateTool({ id: 'mine', ...mine }));
			expect(Option.getOrThrow(yield* ada.tools.get('mine')).record).toMatchObject({
				price: null,
				supplier: ''
			});
			for (const [field, value] of [
				['price', 0],
				['supplier', 'Mine']
			])
				expect(
					yield* Effect.flip(
						gil.client.CreateTool({ id: 'other', ...mine, [field as string]: value })
					)
				).toMatchObject({ _tag: 'FieldClosed', field });
		})
	));

test('a new record takes the default of a field that is closed for its author', () =>
	run(
		Effect.gen(function* () {
			const { ada, gil } = yield* planned();
			const { stage, ...mine } = { ...plan, name: 'Green plan' };
			const { commits: atLeast } = yield* gil.client.CreatePlan({ id: 'P-3', ...mine });
			const found = yield* ada.client.PlanDetails({ id: 'P-3' }, { atLeast });
			expect(found?.record.stage).toBe('draft');
			for (const sent of [stage, 'draft'] as const)
				expect(yield* tagOf(gil.client.CreatePlan({ id: 'P-4', ...mine, stage: sent }))).toBe(
					'FieldClosed'
				);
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

test('a field that can be set once takes its first value and no second', () =>
	run(
		Effect.gen(function* () {
			const { client } = (yield* stocked()).ada;
			const change = (id: string, revision: number, code: string) =>
				client.UpdateTicket({ id, revision, changes: { code } });
			yield* client.CreateTicket({ id: 'later', code: '', series: 'A' });
			yield* change('later', 1, 'K-1');
			yield* client.CreateTicket({ id: 'at once', code: 'K-2', series: 'A' });
			for (const again of [change('later', 2, 'K-3'), change('at once', 1, 'K-3')])
				expect(yield* Effect.flip(again)).toMatchObject({ _tag: 'FieldClosed', field: 'code' });
		})
	));

test('a field that is open without an ID is set by the create and by no change', () =>
	run(
		Effect.gen(function* () {
			const { client } = (yield* stocked()).ada;
			yield* client.CreateTicket({ id: 'first', code: '', series: 'A' });
			const change = { id: 'first', revision: 1, changes: { series: 'B' } };
			expect(yield* tagOf(client.UpdateTicket(change))).toBe('FieldClosed');
		})
	));

const locks = shelfNameRule.current;

test.each<[string, typeof locks, boolean]>([
	['is locked by the ID', locks, true],
	['is locked by a text', { readOnly: ({ values }) => Boolean(values.name) }, true],
	['may be hidden by a text', { hidden: ({ values }) => values.name === 'Cellar' }, false]
])(
	'a title that %s keeps its name, sort, filter and search only when nothing hides it',
	(_, rule, isNamed) =>
		run(
			Effect.gen(function* () {
				yield* Effect.acquireRelease(
					Effect.sync(() => {
						shelfNameRule.current = rule;
					}),
					() =>
						Effect.sync(() => {
							shelfNameRule.current = locks;
						})
				);
				const { ada } = yield* stocked();
				const saw = Option.getOrThrow(yield* ada.tools.get('saw'));
				expect(saw.labels).toEqual(isNamed ? { shelfId: 'Safe' } : {});
				expect(yield* ada.tools.total({ ...everything, search: 'safe' })).toBe(isNamed ? 1 : 0);
				const choices = yield* ada.tools.choices('shelfId', { search: '', values: {} });
				expect(choices.entries.map(({ label }) => label)).toEqual(
					isNamed ? ['Safe', 'Wall'] : ['locked', 'open']
				);

				const { client } = ada;
				const byId = { ...listing, sort: { by: 'name', descending: true } } as const;
				const calls = [
					Effect.map(client.ShelfPage({ ...byId, after: null }), namesIn),
					client.ShelfLastPage(byId),
					client.ShelfCount({ ...everything, filters: { name: [{ contains: 'Safe' }] } }),
					client.ShelfCount({ ...everything, search: 'safe' })
				];
				const answers = yield* Effect.forEach(calls, (call) =>
					Effect.catch(Effect.asSome<unknown, unknown, never>(call), (failure) =>
						Effect.succeed(failure)
					)
				);
				const unseen = { _tag: 'FieldUnseen', field: 'name' };
				expect(answers).toMatchObject(
					isNamed
						? [['Wall', 'Safe'], null, 1, 1].map((value) => ({ value }))
						: [unseen, unseen, unseen, unseen]
				);
			})
		)
);

test('a value for a locked field is refused from a create, a save and an own command', () =>
	run(
		Effect.gen(function* () {
			const { ada, after } = yield* stocked();
			const { client } = ada;
			const closed = { _tag: 'FieldClosed', field: 'note' };
			const sealed = { ...tool, name: 'Sealed' };
			const drill = Effect.map(ada.tools.get('drill'), (found) => Option.getOrThrow(found).record);
			expect(
				yield* Effect.flip(client.CreateTool({ id: 'new', ...sealed, note: 'mine' }))
			).toMatchObject(closed);
			yield* client.CreateTool({ id: 'new', ...sealed });

			yield* after(client.UpdateTool({ id: 'drill', revision: 1, changes: { note: 'sharp' } }));
			const both = { note: 'mine', name: 'Sealed' };
			expect(
				yield* Effect.flip(client.UpdateTool({ id: 'drill', revision: 2, changes: both }))
			).toMatchObject(closed);
			expect(
				yield* Effect.flip(
					client.RefitTool({ id: 'drill', note: 'mine', more: { name: 'Sealed' } })
				)
			).toMatchObject(closed);
			expect(yield* drill).toMatchObject({ name: 'Drill', note: 'sharp', revision: 2 });

			yield* after(client.RefitTool({ id: 'drill', note: 'sharp', more: { name: 'Sealed' } }));
			expect(yield* drill).toMatchObject({ name: 'Sealed', note: 'sharp', revision: 3 });
			expect(
				yield* Effect.flip(client.RefitTool({ id: 'drill', note: 'mine', more: { name: 'Drill' } }))
			).toMatchObject(closed);
			expect(yield* drill).toMatchObject({ name: 'Sealed', note: 'sharp', revision: 3 });
		})
	));

test('an own command takes no value for a hidden field and does not tell whether it is the stored one', () =>
	run(
		Effect.gen(function* () {
			const { ada, gil } = yield* stocked();
			for (const price of [tool.price, tool.price + 1, null])
				expect(
					yield* Effect.flip(gil.client.RefitTool({ id: 'drill', note: null, more: { price } }))
				).toMatchObject({ _tag: 'FieldClosed', field: 'price' });
			yield* ada.client.RefitTool({ id: 'drill', note: null, more: { price: 41 } });
		})
	));

test('the answer to a create or a change holds none of the values', () =>
	run(
		Effect.gen(function* () {
			const { ada } = yield* stocked();
			const created = yield* ada.client.CreateTool({ id: 'new', ...tool });
			expect(created.reply).toEqual({ record: { id: 'new', revision: 1 } });
			const changes = { note: 'sharp' };
			const changed = yield* ada.client.UpdateTool({ id: 'new', revision: 1, changes });
			expect(changed.reply).toEqual({ record: { id: 'new', revision: 2 }, changed: ['note'] });
		})
	));

test('a change of one field closes another that is sent with it', () =>
	run(
		Effect.gen(function* () {
			const { gil } = yield* planned();
			const change = (changes: object) =>
				gil.client.UpdatePlan({ id: 'P-1', revision: 1, changes });
			expect(yield* Effect.flip(change({ team: 'blue', budget: 5 }))).toMatchObject({
				_tag: 'FieldClosed',
				field: 'budget'
			});
			yield* change({ budget: 5 });
		})
	));

const shelved = Effect.fn(function* () {
	const session = yield* stocked();
	const { client } = session.ada;
	const atLeast = receiptsOf(
		yield* Effect.all([
			client.CreateShelf({ id: 'gone', name: 'Old wall', locked: false }),
			client.ArchiveShelf({ id: 'gone' })
		])
	);
	yield* client.ShelfCount(everything, { atLeast });
	return session;
});
const byGuest = { name: 'Drill', supplier: '', note: null, secret: false };

test('a record is accepted as a choice exactly when the form of the same person offers it', () =>
	run(
		Effect.gen(function* () {
			const { as } = yield* shelved();
			const offers = { ada: ['locked', 'open'], gil: ['open'], pia: [] };
			for (const [id, expected] of Object.entries(offers)) {
				const { client, tools } = yield* as(id as PersonId);
				const { entries } = yield* tools.choices('shelfId', { search: '', values: {} });
				expect(entries.map((shelf) => shelf.id).toSorted()).toEqual(expected);
				const accepted = yield* Effect.filter(['locked', 'open', 'gone', 'nowhere'], (shelfId) =>
					client.CreateTool({ id: `${id}-${shelfId}`, ...byGuest, shelfId }).pipe(Effect.isSuccess)
				);
				expect(accepted).toEqual(expected);
			}
		})
	));

test('a create, a change and an own command refuse what nobody offered, and tell nothing of it', () =>
	run(
		Effect.gen(function* () {
			const { ada, gil } = yield* shelved();
			const { client } = gil;
			for (const id of ['gone', 'locked', 'nowhere', '']) {
				const calls = [
					client.CreateTool({ id: 'new', ...byGuest, shelfId: id }),
					client.UpdateTool({ id: 'drill', revision: 1, changes: { note: 'mine', shelfId: id } }),
					client.MoveTool({ id: 'drill', to: id }),
					client.RefitTool({ id: 'drill', note: null, more: { shelfId: id } })
				];
				const refusals = yield* Effect.forEach(calls, (call) =>
					Effect.flip(Effect.asVoid<unknown, object, never>(call))
				);
				expect(refusals.map((refusal) => ({ ...refusal }))).toEqual(
					['shelfId', 'shelfId', 'to', 'shelfId'].map((field) => ({
						_tag: 'ReferenceRefused',
						chosen: [{ field, id }]
					}))
				);
			}
			const { record } = Option.getOrThrow(yield* ada.tools.get('drill'));
			expect(record).toMatchObject({ shelfId: 'open', note: null, revision: 1 });
		})
	));

test('a record keeps a reference that nobody can choose any more until somebody changes it', () =>
	run(
		Effect.gen(function* () {
			const { ada } = yield* stocked();
			const { client } = ada;
			yield* client.ArchiveShelf({ id: 'open' });
			const change = (revision: number, changes: object) =>
				client.UpdateTool({ id: 'drill', revision, changes });
			yield* change(1, { note: 'sharp', shelfId: 'open' });
			yield* client.RefitTool({ id: 'drill', note: 'blunt', more: { shelfId: 'open' } });
			const { commits } = yield* change(3, { shelfId: 'locked' });
			expect(yield* tagOf(change(4, { shelfId: 'open' }))).toBe('ReferenceRefused');
			const found = yield* client.ToolDetails({ id: 'drill' }, { atLeast: commits });
			expect(found?.record).toMatchObject({ note: 'blunt', shelfId: 'locked' });
		})
	));

test('a reference that may stay empty is accepted empty and refused with a wrong one', () =>
	run(
		Effect.gen(function* () {
			const { client } = (yield* planned()).ada;
			const change = (brandId: string | null) =>
				client.UpdatePlan({ id: 'P-2', revision: 1, changes: { brandId } });
			expect(yield* tagOf(change('nowhere'))).toBe('ReferenceRefused');
			const { commits: atLeast } = yield* change(null);
			const found = yield* client.PlanDetails({ id: 'P-2' }, { atLeast });
			expect(found?.record).toMatchObject({ brandId: null });
		})
	));

test('a reference that a create leaves out is the default of its schema, and one that a person sends is checked', () =>
	run(
		Effect.gen(function* () {
			const { ada } = yield* stocked();
			yield* ada.client.ArchiveShelf({ id: 'open' });
			const { commits: atLeast } = yield* ada.client.CreateCrate({ id: 'first' });
			const found = yield* ada.client.CrateDetails({ id: 'first' }, { atLeast });
			expect(found?.record).toMatchObject({ shelfId: 'open' });
			const sent = ada.client.CreateCrate({ id: 'next', shelfId: 'open' });
			expect(yield* Effect.flip(sent)).toMatchObject({
				_tag: 'ReferenceRefused',
				chosen: [{ field: 'shelfId', id: 'open' }]
			});
		})
	));

test('a server with a reference that nobody can check does not start, and says why', () =>
	run(
		Effect.gen(function* () {
			const Fob = Records.Aggregate('Fob', {
				schema: Schema.Struct({
					id: Schema.String,
					keyId: Schema.String.annotate({ admin: { relation: () => Keys.schema } })
				}),
				right: MayBorrow
			});
			const Fobs = Domain.Model('Fobs', { aggregates: [Fob], decisions: Fob.decisions });
			const started = yield* Effect.exit(
				Layer.build(
					Fobs.layer(Layer.empty).pipe(Layer.provide(Domain.InMemory), Layer.provide(guardsLive))
				)
			);
			expect(String(started)).toContain(
				'The input keyId of CreateFob refers to Keys, and the state of Key is not Schema.NullOr of its schema, so nobody can check the choice'
			);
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
			expect(reply).toEqual({ record: { id: 'drill', revision: 4 }, changed: ['price'] });
			const { record, history } = Option.getOrThrow(yield* ada.tools.get('drill'));
			expect(record).toMatchObject({ price: 30, note: 'sharp', name: 'Drill', revision: 4 });
			expect(history.map(({ title, person, changes }) => [title, person, changes])).toEqual([
				[null, 'Bo', [{ field: 'price', before: 50, after: 30 }]],
				[null, 'Bo', [{ field: 'note', before: null, after: 'sharp' }]],
				[null, 'Ada', [{ field: 'price', before: 40, after: 50 }]],
				['Created', 'Ada', []]
			]);
		})
	));

test('the refusal for an old revision tells no more than the keyed read tells the same person', () =>
	run(
		Effect.gen(function* () {
			const { as } = yield* openWorkshop();
			const [ada, pia] = yield* Effect.all((['ada', 'pia'] satisfies PersonId[]).map(as));
			const { client } = ada as Session;
			const visitor = (pia as Session).client;
			yield* client.CreateLabel({ id: 'red', name: 'Red' });
			yield* client.UpdateLabel({ id: 'red', revision: 1, changes: { name: 'Crimson' } });
			expect(yield* tagOf(visitor.LabelDetails({ id: 'red' }))).toBe('NotAllowed');
			const old = { id: 'red', revision: 1, changes: { name: 'Pink' } };
			expect({ ...(yield* Effect.flip(visitor.UpdateLabel(old))) }).toEqual({
				_tag: 'ChangedMeanwhile',
				record: {},
				changes: [{ field: 'name' }]
			});
			expect(yield* Effect.flip(client.UpdateLabel(old))).toMatchObject({
				record: { name: 'Crimson', revision: 2 },
				changes: [{ field: 'name', by: 'Ada', revision: 2 }]
			});
			yield* client.ArchiveLabel({ id: 'red' });
			expect(yield* Effect.flip(visitor.UpdateLabel(old))).toMatchObject({ by: '' });
			expect(yield* Effect.flip(client.UpdateLabel(old))).toMatchObject({ by: 'Ada' });
		})
	));

test('a check in a command written by hand has its text only for a person who may open the record', async () => {
	const spare = { id: 'attic', label: 'Attic', spare: true };
	const sent = { label: 'A' };
	const told = (person: PersonId, stored: typeof spare | null) =>
		KeyRules.checkFit(stored, { ...spare, ...sent }, sent).pipe(
			Effect.flip,
			Effect.provideService(Asker, People[person]),
			Effect.map(({ problems }) => problems),
			Effect.runPromise
		);
	for (const stored of [spare, null]) {
		expect(await told('ada', stored)).toEqual([
			{ fields: ['label'], text: 'This key is a spare one.' }
		]);
		for (const person of ['gil', 'kim'] as const)
			expect(await told(person, stored)).toEqual([{ fields: ['label'], text: null }]);
	}
});

test('a check that reads what a person may not read is refused without its text', () =>
	run(
		Effect.gen(function* () {
			const { as } = yield* openWorkshop();
			const [ada, pia] = yield* Effect.all((['ada', 'pia'] satisfies PersonId[]).map(as));
			yield* (ada as Session).client.CreateLabel({ id: 'red', name: 'Crimson' });
			const naming = ({ client }: Session) =>
				Effect.flip(client.UpdateLabel({ id: 'red', revision: 1, changes: { name: 'red' } }));
			expect(yield* naming(ada as Session)).toMatchObject({
				problems: [{ fields: [], text: 'The name says more than the ID.' }]
			});
			expect(yield* naming(pia as Session)).toMatchObject({
				_tag: 'RecordUnfit',
				problems: [{ fields: [], text: null }]
			});
			expect(
				yield* Effect.flip((pia as Session).client.CreateLabel({ id: 'new', name: 'Loud' }))
			).toMatchObject({ problems: [{ fields: [], text: 'Loud is not calm.' }] });
			const extending = ({ client }: Session, name: string) =>
				Effect.flip(client.ExtendLabel({ id: 'red', name }));
			expect(yield* extending(ada as Session, ' as a cherry in June')).toMatchObject({
				problems: [{ fields: [], text: '"Crimson as a cherry in June" is too long.' }]
			});
			expect(yield* extending(pia as Session, ' as a cherry in June')).toMatchObject({
				_tag: 'RecordUnfit',
				problems: [{ fields: [], text: null }]
			});
		})
	));

test('an aggregate by hand refuses a locked value with one call', () =>
	run(
		Effect.gen(function* () {
			const { as } = yield* openWorkshop();
			const { client, keys } = yield* as('ada');
			const label = (text: string) => client.LabelKey({ ringId: 'r', id: 'front', label: text });
			const atLeast = yield* label('Front door');
			yield* label('Front door');
			expect(yield* Effect.flip(label('Back door'))).toMatchObject({
				_tag: 'FieldClosed',
				field: 'label'
			});
			yield* client.KeyPage(
				{ ...everything, sort: { by: 'label', descending: false }, take: 25, after: null },
				{ atLeast }
			);
			const { record, locked } = Option.getOrThrow(yield* keys.get('front'));
			expect(record).toMatchObject({ label: 'Front door' });
			expect(locked).toEqual(['label']);
		})
	));

test('a command by hand may send the stored list of a locked field again', () =>
	run(
		Effect.gen(function* () {
			const { checkOpen } = Records.Rules({
				schema: Schema.Struct({ id: Schema.String, marks: Schema.Array(Schema.String) }),
				access: { marks: { readOnly: () => true } }
			});
			const stored = { id: 'front', marks: ['A', 'B'] };
			yield* checkOpen(stored, { marks: ['A', 'B'] });
			expect(yield* Effect.flip(checkOpen(stored, { marks: ['B', 'A'] }))).toMatchObject({
				_tag: 'FieldClosed',
				field: 'marks'
			});
		}).pipe(Effect.provideService(Asker, People.ada))
	));

test('an archived record leaves the list, stays under the filter and takes no change', () =>
	run(
		Effect.gen(function* () {
			const { ada, bo, after } = yield* stocked();
			yield* after(ada.client.ArchiveTool({ id: 'drill' }));
			expect(namesIn(yield* ada.tools.list(listing, null))).toEqual(['Laser', 'Saw']);
			expect(yield* ada.tools.total(everything)).toBe(2);
			const archived = { ...listing, filters: { archived: [true] } };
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
				'Move',
				'Archive',
				'Restore'
			]);
		})
	));

const recording = () => {
	const kept: Array<Write<unknown>> = [];
	const gate = Latch.makeUnsafe(true);
	const layer = Layer.effect(
		RecordStore,
		Effect.map(RecordStore, (store) => ({
			...store,
			table: <S extends RecordSchema>(shape: TableShape<S>) =>
				Effect.map(store.table(shape), (table): Table<S['Type']> => ({
					...table,
					write: (writes) =>
						Effect.gen(function* () {
							yield* Latch.await(gate);
							if (shape.name === 'Tools') kept.push(...writes);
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
			yield* ada.client.CreateShelf(wall);
			yield* ada.client.CreateTool({ id: 'drill', ...tool });
			yield* ada.client.UpdateTool({ id: 'drill', revision: 1, changes: { price: 50 } });
			yield* ada.client.ArchiveTool({ id: 'drill' });
			yield* ada.client.CreateTool({ id: 'saw', ...tool, name: 'Saw' });
			const all = { ...listing, filters: { archived: [true] } };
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

test.each([1, 2, 4])('a store that fails %i times in a row loses no row', (failures) =>
	run(
		Effect.gen(function* () {
			let failed = 0;
			const failing = Layer.effect(
				RecordStore,
				Effect.map(RecordStore, (store) => ({
					...store,
					table: <S extends RecordSchema>(shape: TableShape<S>) =>
						Effect.map(store.table(shape), (table): Table<S['Type']> => ({
							...table,
							write: (writes) =>
								Effect.suspend(() => {
									if (shape.name !== 'Tools' || failed === failures) return table.write(writes);
									failed += 1;
									return Effect.die('the database is away');
								})
						}))
				}))
			).pipe(Layer.provide(RecordStore.layerMemory));
			const { as } = yield* openWorkshop(failing);
			const ada = yield* as('ada');
			yield* ada.client.CreateShelf(wall);
			const { commits: atLeast } = yield* ada.client.CreateTool({ id: 'drill', ...tool });
			const page = yield* ada.client.ToolPage({ ...listing, after: null }, { atLeast });
			expect(namesIn(page)).toEqual(['Drill']);
			expect(failed).toBe(failures);
		}).pipe(Effect.provideService(References.MinimumLogLevel, 'None'))
	)
);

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

test.each(['another kind', 'its own kind'])(
	'an open record shows the change of a colleague, also after this person made a record of %s that names it',
	(kind) =>
		run(
			Effect.gen(function* () {
				const { ada, bo } = yield* stocked();
				yield* bo.client.CreateCrate({ id: 'big' });
				const isOwnKind = kind === 'its own kind';
				const id = isOwnKind ? 'big' : 'open';
				const { get, watch } = isOwnKind
					? (ada.crates as never as Session['shelves'])
					: ada.shelves;
				if (!watch) throw new Error('nothing to watch');
				const known = Option.getOrThrow(
					yield* get(id).pipe(Effect.repeat({ until: Option.isSome }))
				);
				yield* bo.client.UpdateShelf({ id: 'open', revision: 1, changes: { locked: true } });
				yield* bo.client.UpdateCrate({ id: 'big', revision: 1, changes: { shelfId: 'locked' } });
				yield* ada.tools.run(Tools.create, { id: 'awl', ...tool }, { commandId: 'awl' });
				yield* ada.crates.run(Crates.create, { id: 'small', insideId: 'big' }, { commandId: 'in' });
				const seen = Option.getOrThrow(yield* Stream.runHead(watch(id, known)));
				expect(Option.getOrThrow(seen).record).toMatchObject({ id, revision: 2 });
			})
		)
);

test('an open record shows the change of a colleague, also after this person changed its neighbour in one stream', () =>
	run(
		Effect.gen(function* () {
			const { context, as } = yield* openWorkshop();
			const by = { id: 'ada', name: 'Ada' };
			const blank = (id: string) => new KeyCut({ made: { id, label: '', spare: false }, by });
			yield* Effect.flatMap(KeyRing, (ring) =>
				ring.import('ring', [blank('front'), blank('back')], { commandId: 'seed' })
			).pipe(Effect.provide(context));
			const [ada, bo] = [yield* as('ada'), yield* as('bo')];
			const { get, run: send, watch } = ada.keys;
			if (!watch) throw new Error('nothing to watch');
			const known = Option.getOrThrow(
				yield* get('front').pipe(Effect.repeat({ until: Option.isSome }))
			);
			const naming = (id: string) => ({ ringId: 'ring', id, label: `The ${id} door` });
			yield* bo.client.LabelKey(naming('front'));
			yield* send({ command: LabelKey } as never, naming('back') as never, { commandId: 'back' });
			const seen = Option.getOrThrow(yield* Stream.runHead(watch('front', known)));
			expect(Option.getOrThrow(seen).record).toMatchObject({ label: 'The front door' });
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
			const atLeast = [{ stream: 'Key/ring', version: 6 }];
			yield* ada.client.KeyCount(everything, { atLeast });
			yield* ada.client.KeyDetails({ id: 'found' }, { atLeast });
			expect(yield* labels(ada)).toHaveLength(3);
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

const plan = { team: 'red', brandId: null, stage: 'final', budget: 71, code: 'heron' } as const;
const byName = { ...everything, sort: { by: 'name', descending: false }, take: 25 } as const;

const planned = Effect.fn(function* () {
	const { as } = yield* openWorkshop();
	const [ada, bo, gil] = yield* Effect.all((['ada', 'bo', 'gil'] satisfies PersonId[]).map(as));
	const { client } = ada as Session;
	planRule.current = () => ({});
	const atLeast = receiptsOf(
		yield* Effect.all([
			client.CreateBrand({ id: 'b', name: 'Hartwell' }),
			client.CreateLabel({ id: 'l', name: 'urgent' }),
			client.CreatePlan({ id: 'P-1', name: 'Red plan', ...plan }),
			client.CreatePlan({ id: 'P-2', name: 'Blue plan', ...plan, team: 'blue', brandId: 'b' })
		])
	);
	yield* client.PlanPage({ ...byName, after: null }, { atLeast });
	return { ada, bo, gil } as {
		readonly ada: Session;
		readonly bo: Session;
		readonly gil: Session;
	};
});

type Rule = typeof planRule.current;
const RULES: Readonly<Record<string, readonly [Rule, readonly string[]]>> = {
	alone: [({ team }) => ({ team }), []],
	'in an operator': [({ team }) => ({ team: { not: team as string } }), []],
	'in a list': [({ team }) => ({ team: { notIn: [team as string] } }), []],
	'in AND': [({ team }) => ({ AND: [{ stage: 'final' }, { team }] }), []],
	'in one half of OR': [({ team }) => ({ OR: [{ team }, { name: 'Blue plan' }] }), ['Blue plan']],
	'in NOT': [({ team }) => ({ NOT: { team } }), []],
	'in OR under NOT': [({ team }) => ({ NOT: { OR: [{ team }, { name: 'Blue plan' }] } }), []],
	'in AND under NOT': [
		({ team }) => ({ NOT: { AND: [{ team }, { name: 'Blue plan' }] } }),
		['Red plan']
	],
	'in NOT under NOT': [({ team }) => ({ NOT: { NOT: { team } } }), []],
	'as the whole of NOT': [() => ({ NOT: undefined }), []],
	'as the whole of AND': [() => ({ AND: undefined }), []],
	'as the whole rule': [() => undefined as never, []]
};

test.each(Object.entries(RULES))(
	'a rule with a value that the person lacks, %s, opens no row',
	(_, [rule, seen]) =>
		run(
			Effect.gen(function* () {
				const { bo } = yield* planned();
				planRule.current = rule;
				expect(namesIn(yield* bo.plans.list(byName, null))).toEqual(seen);
				expect(yield* bo.plans.total(everything)).toBe(seen.length);
				for (const [id, name] of [
					['P-1', 'Red plan'],
					['P-2', 'Blue plan']
				] as const) {
					const found = Option.getOrNull(yield* bo.plans.get(id));
					expect(found ? [found.record.name] : []).toEqual(seen.filter((each) => each === name));
					if (!found) expect(yield* tagOf(bo.client.ArchivePlan({ id }))).toBe('RecordMissing');
				}
			})
		)
);

test('a rule with a value that the person has opens the rows with it', () =>
	run(
		Effect.gen(function* () {
			const { ada } = yield* planned();
			planRule.current = ({ team }) => ({ team });
			expect(namesIn(yield* ada.plans.list(byName, null))).toEqual(['Red plan']);
		})
	));

test('a field with a default keeps its value when a change leaves it out', () =>
	run(
		Effect.gen(function* () {
			const { ada, gil } = yield* planned();
			const receipt = yield* ada.client.UpdatePlan({
				id: 'P-1',
				revision: 1,
				changes: { name: 'Red draft' }
			});
			yield* ada.client.PlanDetails({ id: 'P-1' }, { atLeast: receipt.commits });
			const { record, history } = Option.getOrThrow(yield* ada.plans.get('P-1'));
			expect(record.stage).toBe('final');
			expect(history[0]?.changes).toEqual([
				{ field: 'name', before: 'Red plan', after: 'Red draft' }
			]);
			const { entries } = yield* gil.plans.list(byName, null);
			expect(entries.map(({ record }) => 'stage' in record)).toEqual([false, false]);
			const conflict = yield* Effect.flip(
				gil.client.UpdatePlan({ id: 'P-1', revision: 1, changes: { name: 'Mine' } })
			);
			expect(conflict).toMatchObject({ _tag: 'ChangedMeanwhile' });
			expect('record' in conflict && 'stage' in conflict.record).toBe(false);
		})
	));

test('a field that a record can hide is neither sorted, filtered nor searched', () =>
	run(
		Effect.gen(function* () {
			const { ada, gil } = yield* planned();
			const { entries } = yield* gil.plans.list(byName, null);
			expect(entries.map(({ record }) => record.budget)).toEqual([undefined, 71]);
			const byBudget = { ...byName, sort: { by: 'budget', descending: false } } as const;
			const ofCode = { ...byName, filters: { code: [{ contains: 'heron' }] } };
			const calls = ({ client }: Session) => [
				client.PlanPage({ ...byBudget, after: null }),
				client.PlanPage({ ...byBudget, after: '71:P-1' }),
				client.PlanLastPage(byBudget),
				client.PlanPage({ ...ofCode, after: null }),
				client.PlanCount({ search: '', filters: ofCode.filters }),
				client.PlanLastPage(ofCode)
			];
			for (const call of calls(gil))
				expect(yield* Effect.flip(Effect.asVoid<unknown, unknown, never>(call))).toMatchObject({
					_tag: 'FieldUnseen',
					field: expect.stringMatching(/^(budget|code)$/)
				});
			for (const call of calls(ada)) yield* Effect.asVoid<unknown, unknown, never>(call);
			const hits = { search: 'heron', filters: {} };
			expect(yield* ada.client.PlanCount(hits)).toBe(2);
			expect(yield* gil.client.PlanCount(hits)).toBe(0);
			expect(yield* gil.client.PlanCount({ ...hits, search: 'plan' })).toBe(2);
		})
	));

test('of two aggregates with one schema a reference gets the names and choices of its own', () =>
	run(
		Effect.gen(function* () {
			const { ada } = yield* planned();
			const { labels } = Option.getOrThrow(yield* ada.plans.get('P-2'));
			expect(labels).toEqual({ brandId: 'Hartwell' });
			expect(yield* ada.plans.choices('brandId', { search: '', values: {} })).toEqual({
				entries: [{ id: 'b', label: 'Hartwell' }],
				complete: true
			});
		})
	));

test('an id that the schema refuses, or an empty one, is refused with its reason', () =>
	run(
		Effect.gen(function* () {
			const { ada } = yield* planned();
			const { client } = ada;
			expect(
				yield* Effect.flip(client.CreatePlan({ id: 'wrong', name: 'New', ...plan }))
			).toMatchObject({ _tag: 'RecordIdRefused', reason: expect.stringContaining('^P-') });
			expect(yield* tagOf(client.CreateBrand({ id: '', name: 'Nobody' }))).toBe('RecordIdRefused');
		})
	));

test('a move between two records of one name stands in the history', () =>
	run(
		Effect.gen(function* () {
			const { ada, after } = yield* stocked();
			yield* after(ada.client.CreateShelf({ id: 'other', name: 'Wall', locked: false }));
			yield* after(
				ada.client.UpdateTool({ id: 'drill', revision: 1, changes: { shelfId: 'other' } })
			);
			const { history } = Option.getOrThrow(yield* ada.tools.get('drill'));
			expect(history[0]?.changes).toEqual([{ field: 'shelfId', before: 'Wall', after: 'Wall' }]);
		})
	));

const fair = {
	name: 'Fair',
	soldIn: ['web'],
	tags: ['new'],
	rumours: [],
	secret: false
} as const;

test('the history names both lists of a change, and a list that is sent again is no change', () =>
	run(
		Effect.gen(function* () {
			const { ada } = yield* stocked();
			const { client } = ada;
			yield* client.CreateBrand({ id: 'fair', ...fair });
			const same = { soldIn: ['web'], tags: ['new'] } as const;
			yield* client.UpdateBrand({ id: 'fair', revision: 1, changes: same });
			const { commits: atLeast } = yield* client.UpdateBrand({
				id: 'fair',
				revision: 1,
				changes: { soldIn: ['web', 'store'], tags: [] }
			});
			yield* client.BrandDetails({ id: 'fair' }, { atLeast });
			const { history, record } = Option.getOrThrow(yield* ada.brands.get('fair'));
			expect(record.soldIn).toEqual(['web', 'store']);
			expect(history.map(({ changes }) => changes)).toEqual([
				[
					{ field: 'soldIn', before: ['web'], after: ['web', 'store'] },
					{ field: 'tags', before: ['new'], after: [] }
				],
				[]
			]);
		})
	));

test('of two people who change one list the second is told, and the server refuses a value twice', () =>
	run(
		Effect.gen(function* () {
			const { ada, bo } = yield* stocked();
			yield* ada.client.CreateBrand({ id: 'fair', ...fair });
			const change = (client: typeof ada.client, changes: object) =>
				client.UpdateBrand({ id: 'fair', revision: 1, changes });
			yield* change(ada.client, { tags: ['new', 'red'] });
			expect(yield* tagOf(change(bo.client, { tags: ['new', 'blue'] }))).toBe('ChangedMeanwhile');
			yield* change(bo.client, { soldIn: ['store'] });
			const twice = change(bo.client, { soldIn: ['store', 'store'] });
			expect(Cause.pretty(yield* Effect.flip(Effect.sandbox(twice)))).toContain(
				'Choose each value only once.'
			);
		})
	));

test('an order by a list is refused', () => {
	const Marks = Records.Resource('Marks', {
		from: Records.Aggregate('Mark', {
			schema: Schema.Struct({ id: Schema.String, marks: Admin.Tags({ most: 3 }) }),
			right: MayBorrow
		}),
		right: MayBorrow,
		title: 'id',
		sorts: ['marks']
	});
	expect(() => Marks.reads.list.definition.waitsFor).toThrow(
		'Marks cannot sort by marks, because it holds a list'
	);
});

test('an own command offers records under a name that is no field of the schema', () =>
	run(
		Effect.gen(function* () {
			const { ada, gil, after } = yield* stocked();
			const offered = (session: Session) =>
				Effect.map(session.client.ToolChoices({ field: 'to', search: '' }), ({ entries }) =>
					entries.map(({ label }) => label)
				);
			expect(yield* offered(ada)).toEqual(['Safe', 'Wall']);
			expect(yield* offered(gil)).toEqual(['Wall']);
			yield* after(ada.client.MoveTool({ id: 'drill', to: 'locked' }));
			const { record } = Option.getOrThrow(yield* ada.tools.get('drill'));
			expect(record.shelfId).toBe('locked');
		})
	));

test('an option that nobody reads stops the start', () => {
	const schema = Schema.Struct({ id: Schema.String, name: Schema.String });
	const see = () => ({ name: 'Ada' });
	expect(() =>
		// @ts-expect-error The types refuse it too
		Records.Aggregate('Secret', { schema, right: MayBorrow, see })
	).toThrow(
		'Secret has no option see. It takes schema, right, archives, restores, deletes, ordered, sees'
	);
	const aggregate = Records.Aggregate('Secret', { schema, right: MayBorrow });
	expect(() =>
		// @ts-expect-error The types refuse it too
		Records.ByHand({ aggregate, schema, record: () => null, see })
	).toThrow('Records.ByHand has no option see. It takes aggregate, schema, record');
});
