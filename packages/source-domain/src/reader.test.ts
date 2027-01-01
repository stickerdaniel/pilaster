import type * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import { identity } from 'effect/Function';
import * as Layer from 'effect/Layer';
import * as References from 'effect/References';
import * as Scope from 'effect/Scope';
import { afterAll, beforeAll, describe, expect, expectTypeOf, test } from 'vitest';
import type { RecordSchema } from '#repo/core/internal';
import type { Actor } from './flat.ts';
import { listedOf } from './origin.ts';
import { readerOf, type Log, type Person } from './reader.ts';
import { RecordStore, type Table } from './store.ts';
import { startPostgres } from './testing/postgres.ts';
import {
	guardsLive,
	holds,
	KeyCut,
	KeyMelted,
	KeyRing,
	Keys,
	Labels,
	MaySeeShelves,
	openWorkshop,
	People,
	planRule,
	Tools
} from './testing/workshop.ts';

const scope = Scope.makeUnsafe();
const run = <A, E>(effect: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.provideService(effect, Scope.Scope, scope));

let postgres: Effect.Success<typeof startPostgres>;
beforeAll(async () => {
	postgres = await run(startPostgres);
}, 120_000);
afterAll(() => run(Scope.close(scope, Exit.void)));

const STORES = {
	memory: Effect.succeed(RecordStore.layerMemory),
	Postgres: Effect.suspend(() => Effect.map(postgres.emptyDatabase, ({ store }) => store))
};

const everything = { search: '', filters: {} } as const;
const byName = { ...everything, sort: { by: 'name', descending: false }, take: 25 } as const;
const tool = {
	shelfId: 'open',
	price: 40,
	supplier: 'Hartwell',
	note: null,
	secret: false
};
const row = (id: string) => ({ id, name: id, ...tool, revision: 1, archived: false });
const { ada, gil, kim, pia } = People as unknown as Readonly<Record<keyof typeof People, Person>>;

interface Shown {
	readonly schema: RecordSchema;
	readonly resourceName: string;
	readonly views: readonly [unknown, unknown];
}

type Services = Effect.Success<ReturnType<typeof openWorkshop>>['context'];

const openReader = (context: Services, { schema, resourceName, views: [log] }: Shown) =>
	Effect.provide(
		readerOf({ holds }, listedOf(schema, resourceName), log as Log<'Tool'>),
		context as Context.Context<Effect.Services<ReturnType<typeof readerOf<'Tool'>>>>
	);

const openRows = (context: Services, { schema, resourceName }: Shown) =>
	Effect.provide(
		Effect.flatMap(RecordStore, ({ table }) => table(listedOf(schema, resourceName).shape)),
		context
	) as Effect.Effect<Pick<Table<object>, 'write'>>;

const idsOf = (rows: ReadonlyArray<{ readonly record: { readonly id: string } }>) =>
	rows.map(({ record }) => record.id);

type Reader = Effect.Success<ReturnType<typeof openReader>>;

test('the author of an event does not pass for a person whose rights are asked now', () => {
	expectTypeOf<Person>().toExtend<Parameters<Reader['known']>[0]>();
	expectTypeOf<Actor>().not.toExtend<Parameters<Reader['known']>[0]>();
	expectTypeOf<Actor>().not.toExtend<Parameters<Reader['count']>[0]>();
});

const failureOf = <A, E, R>(call: Effect.Effect<A, E, R>) => Effect.flip(Effect.asVoid(call));

describe.each(Object.keys(STORES) as ReadonlyArray<keyof typeof STORES>)('%s', (kind) => {
	const opened = Effect.gen(function* () {
		const { context, as } = yield* openWorkshop(yield* STORES[kind]);
		const { client } = yield* as('ada');
		const saved = [
			yield* client.CreateShelf({ id: 'open', name: 'Wall', locked: false }),
			yield* client.CreateTool({ id: 'drill', name: 'Drill', ...tool }),
			yield* client.CreateTool({ id: 'saw', name: 'Saw', ...tool, price: 60 }),
			yield* client.CreateTool({ id: 'laser', name: 'Laser', ...tool, secret: true }),
			yield* client.CreateTool({ id: 'axe', name: 'Axe', ...tool }),
			yield* client.ArchiveTool({ id: 'axe' })
		];
		const atLeast = saved.flatMap(({ commits }) => commits);
		yield* client.ToolCount(everything, { atLeast });
		yield* client.ToolDetails({ id: 'axe' }, { atLeast });
		return { context, as, client };
	});

	const planned = Effect.gen(function* () {
		const { as } = yield* openWorkshop(yield* STORES[kind]);
		const [ada, gil, pia] = [
			(yield* as('ada')).client,
			(yield* as('gil')).client,
			(yield* as('pia')).client
		];
		const brands = [
			yield* ada.CreateBrand({ id: 'fair', name: 'Fair' }),
			yield* ada.CreateBrand({ id: 'heist', name: 'Heist', secret: true })
		];
		const plans = yield* Effect.forEach(
			[
				['fair', 'draft', 10, 'heron'],
				['fair', 'final', 40, 'finch'],
				['heist', 'final', 50, 'heron'],
				[null, 'draft', 30, 'heron'],
				[null, 'draft', 70, 'stork'],
				['heist', 'draft', 80, 'finch'],
				[null, 'final', 90, 'heron']
			] as const,
			([brandId, stage, budget, code], index) =>
				ada.CreatePlan({
					id: `P-${index + 1}`,
					name: `Plan ${index + 1}`,
					team: 'red',
					brandId,
					stage,
					budget,
					code
				})
		);
		const atLeast = [...brands, ...plans].flatMap(({ commits }) => commits);
		yield* ada.PlanCount(everything, { atLeast });
		yield* ada.PlanChoices({ field: 'brandId', search: '' }, { atLeast });
		return { ada, gil, pia };
	});

	test('a rule, the archive and a hidden field narrow each answer for this person', () =>
		run(
			Effect.gen(function* () {
				const { as, client } = yield* opened;
				const guest = (yield* as('gil')).client;
				const listed = (client: typeof guest, filters: object = {}) =>
					Effect.map(client.ToolPage({ ...byName, filters, after: null }), ({ entries }) =>
						idsOf(entries as never)
					);
				expect(yield* listed(client)).toEqual(['drill', 'laser', 'saw']);
				expect(yield* listed(guest)).toEqual(['drill', 'saw']);
				expect(yield* listed(guest, { archived: [true] })).toEqual(['axe']);
				expect(yield* guest.ToolTally({ ...everything, by: 'shelfId' })).toMatchObject({
					count: 2,
					parts: [{ value: 'open', label: 'Wall', count: 2 }]
				});
				const ofHartwell = { ...byName, filters: { supplier: [{ contains: 'Hartwell' }] } };
				const byPrice = { ...byName, sort: { by: 'price', descending: true } } as const;
				for (const [field, call] of [
					['supplier', guest.ToolPage({ ...ofHartwell, after: null })],
					['supplier', guest.ToolCount({ search: '', filters: ofHartwell.filters })],
					['price', guest.ToolPage({ ...byPrice, after: null })],
					['price', guest.ToolLastPage(byPrice)],
					['supplier', guest.ToolTally({ ...everything, by: 'supplier' })]
				] as const)
					expect(yield* failureOf<unknown, unknown, never>(call)).toMatchObject({
						_tag: 'FieldUnseen',
						field
					});
			})
		));

	test('the tags on offer are those of the records that this person sees, a new one right after its save', () =>
		run(
			Effect.gen(function* () {
				const { as } = yield* openWorkshop(yield* STORES[kind]);
				const [staff, guest] = [(yield* as('ada')).client, (yield* as('gil')).client];
				const offered = (client: typeof staff, search = '', field = 'tags') =>
					Effect.map(client.BrandChoices({ field, search }), ({ entries, complete }) => ({
						tags: entries.map(({ id }) => id),
						complete
					}));
				expect(yield* offered(staff)).toEqual({ tags: [], complete: true });
				const saved = [
					yield* staff.CreateBrand({ id: 'fair', name: 'Fair', tags: ['Zebra', 'ärger', 'art'] }),
					yield* staff.CreateBrand({
						id: 'heist',
						name: 'Heist',
						tags: ['vault', 'art'],
						secret: true
					}),
					yield* staff.CreateBrand({ id: 'old', name: 'Old', tags: ['faded'] })
				];
				const atLeast = saved.flatMap(({ commits }) => commits);
				const afterSave = yield* staff.BrandChoices({ field: 'tags', search: '' }, { atLeast });
				expect(afterSave.entries).toHaveLength(5);
				expect((yield* offered(staff)).tags).toEqual(['ärger', 'art', 'faded', 'vault', 'Zebra']);
				expect((yield* offered(guest)).tags).toEqual(['ärger', 'art', 'faded', 'Zebra']);
				expect(yield* offered(guest, 'VAULT')).toEqual({ tags: [], complete: false });
				for (const typed of ['ÄRG', 'arg'])
					expect(yield* offered(guest, typed)).toEqual({ tags: ['ärger'], complete: false });

				const archived = yield* staff.ArchiveBrand({ id: 'old' });
				yield* staff.BrandCount(everything, { atLeast: archived.commits });
				expect((yield* offered(guest)).tags).toEqual(['ärger', 'art', 'Zebra']);

				const many = Array.from({ length: 60 }, (_, index) => `t${String(index).padStart(2, '0')}`);
				const crowded = yield* staff.CreateBrand({
					id: 'many',
					name: 'Many',
					tags: many
				});
				yield* staff.BrandCount(everything, { atLeast: crowded.commits });
				const first = yield* offered(guest);
				expect(first.tags).toHaveLength(50);
				expect(first.complete).toBe(false);
				expect((yield* offered(guest, 't59')).tags).toEqual(['t59']);

				const mayOpenOnly = (yield* as('pia')).client;
				expect(yield* mayOpenOnly.BrandDetails({ id: 'fair' })).toMatchObject({
					record: { tags: ['Zebra', 'ärger', 'art'] }
				});
				expect(yield* offered(mayOpenOnly)).toEqual({ tags: [], complete: false });
			})
		));

	test('a person gets no tags of a field that is hidden from them, and nobody gets words of another field', () =>
		run(
			Effect.gen(function* () {
				const { as } = yield* openWorkshop(yield* STORES[kind]);
				const [staff, guest] = [(yield* as('ada')).client, (yield* as('gil')).client];
				const asked = (client: typeof staff, field: string) =>
					failureOf(client.BrandChoices({ field, search: '' }));
				expect(yield* asked(guest, 'rumours')).toMatchObject({
					_tag: 'FieldUnseen',
					field: 'rumours'
				});
				expect((yield* staff.BrandChoices({ field: 'rumours', search: '' })).entries).toEqual([]);
				for (const field of ['name', 'soldIn', 'none'])
					expect(yield* asked(staff, field)).toMatchObject({ _tag: 'FieldUnseen', field });
			})
		));

	test('a rule over a field that the record lacks opens no row, and its opposite each one', () =>
		run(
			Effect.gen(function* () {
				const { client } = yield* opened;
				const rule = planRule.current;
				yield* Effect.addFinalizer(() => Effect.sync(() => (planRule.current = rule)));
				const { commits: atLeast } = yield* client.CreatePlan({
					id: 'P-1',
					name: 'Plan',
					team: 'red',
					brandId: null,
					stage: 'final',
					budget: 71,
					code: 'heron'
				});
				const counted = (current: object) => {
					planRule.current = () => current;
					return client.PlanCount(everything, { atLeast });
				};
				expect(yield* counted({})).toBe(1);
				expect(yield* counted({ nowhere: 'red' })).toBe(0);
				expect(yield* counted({ NOT: { nowhere: 'red' } })).toBe(1);
			}).pipe(Effect.scoped)
		));

	test('the rows after an id come once each, while others are added and removed', () =>
		run(
			Effect.gen(function* () {
				const { context } = yield* opened;
				const reader = yield* openReader(context, Tools);
				const table = yield* openRows(context, Tools);
				const write = (id: string, seq: number, row: object | null) => ({
					id,
					row,
					stream: `Tool/${id}`,
					seq
				});
				const idAt = (index: number) =>
					`${index % 2 === 0 ? 'T' : 't'}${String(index).padStart(4, '0')}`;
				const stay = Array.from({ length: 2500 }, (_, index) => idAt(index));
				const leave = stay.slice(0, 500).map((id) => `${id}-leaves`);
				yield* table.write([...stay, ...leave].map((id) => write(id, 1, row(id))));

				const seen: string[] = [];
				let last: string | null = null;
				for (let round = 0; round < 20; round += 1) {
					const rows: ReadonlyArray<{ readonly record: { readonly id: string } }> =
						yield* reader.after(gil, { ...everything, id: last, take: 300 });
					seen.push(...idsOf(rows));
					if (rows.length < 300) break;
					const newest = seen.at(-1) ?? '';
					last = newest;
					const added = [`a-${round}`, `${newest}-added`, `z-${round}`];
					yield* table.write([
						...added.map((id) => write(id, 1, row(id))),
						...[newest, ...leave.slice(round * 50, round * 50 + 50)].map((id) => write(id, 2, null))
					]);
				}
				expect(new Set(seen).size).toBe(seen.length);
				expect(seen.filter((id) => stay.includes(id)).toSorted()).toEqual(stay.toSorted());
				expect(seen).toContain('drill');
				expect(seen).not.toContain('laser');
				expect(seen).not.toContain('axe');
			})
		));

	test('the rows after an id follow the search and the filters, and refuse a field out of sight', () =>
		run(
			Effect.gen(function* () {
				const reader = yield* openReader((yield* opened).context, Tools);
				const from = { id: null, take: 25 };
				const found = (asked: object) =>
					Effect.map(reader.after(ada, { ...everything, ...from, ...asked }), idsOf);
				expect(yield* found({})).toEqual(['drill', 'laser', 'saw']);
				expect(yield* found({ id: 'drill', take: 1 })).toEqual(['laser']);
				expect(yield* found({ search: 'wall', id: 'laser' })).toEqual(['saw']);
				expect(yield* found({ filters: { archived: [true] } })).toEqual(['axe']);
				for (const [filters, field] of [
					[{ supplier: [{ contains: 'Hartwell' }] }, 'supplier'],
					[{ OR: [{ supplier: 'Hartwell' }] }, 'OR'],
					[{ nowhere: [1] }, 'nowhere']
				] as const)
					for (const call of [
						reader.after(gil, { search: '', filters, ...from }),
						reader.count(gil, { search: '', filters }),
						reader.tally(gil, { search: '', filters, by: null }),
						reader.page(gil, { ...byName, filters, after: null })
					])
						expect(yield* failureOf<unknown, unknown, never>(call)).toMatchObject({
							_tag: 'FieldUnseen',
							field
						});
			})
		));

	test('several values of one filter widen a list, two filters narrow it, and each answer agrees', () =>
		run(
			Effect.gen(function* () {
				const { ada } = yield* planned;
				const answers = Effect.fn(function* (filters: object) {
					const listing = {
						search: '',
						filters,
						sort: { by: 'budget', descending: true },
						take: 5
					} as const;
					const pages: string[][] = [];
					let after: string | null = null;
					do {
						const page: Effect.Success<ReturnType<typeof ada.PlanPage>> = yield* ada.PlanPage({
							...listing,
							after
						});
						pages.push(page.entries.map(({ record }) => record.id));
						after = page.next;
					} while (after);
					const count = yield* ada.PlanCount({ search: '', filters });
					const tally = yield* ada.PlanTally({ search: '', filters, by: 'stage' });
					const cursor = yield* ada.PlanLastPage(listing);
					const last = yield* ada.PlanPage({ ...listing, after: cursor });
					expect(tally.count).toBe(count);
					expect(last.entries.map(({ record }) => record.id)).toEqual(pages.at(-1));
					return { ids: pages.flat(), count, parts: tally.parts.map((part) => part.count) };
				});
				expect(yield* answers({ code: [{ contains: 'heron' }, { contains: 'finch' }] })).toEqual({
					ids: ['P-7', 'P-6', 'P-3', 'P-2', 'P-4', 'P-1'],
					count: 6,
					parts: [3, 3]
				});
				expect(yield* answers({ brandId: [null] })).toEqual({
					ids: ['P-7', 'P-5', 'P-4'],
					count: 3,
					parts: [2, 1]
				});
				expect(yield* answers({ brandId: ['fair', null] })).toEqual({
					ids: ['P-7', 'P-5', 'P-2', 'P-4', 'P-1'],
					count: 5,
					parts: [3, 2]
				});
				expect(
					yield* answers({
						brandId: ['fair', null],
						stage: ['final'],
						code: [{ contains: 'heron' }, { contains: 'finch' }]
					})
				).toEqual({ ids: ['P-7', 'P-2'], count: 2, parts: [2] });
				expect(yield* answers({ brandId: [] })).toEqual({ ids: [], count: 0, parts: [] });
			})
		));

	test('a related record out of sight is no choice, and a filter by its id finds nothing', () =>
		run(
			Effect.gen(function* () {
				const { ada, gil, pia } = yield* planned;
				const offered = (client: typeof ada) =>
					Effect.map(client.PlanChoices({ field: 'brandId', search: '' }), ({ entries }) =>
						entries.map(({ id }) => id)
					);
				expect(yield* offered(ada)).toEqual(['fair', 'heist']);
				expect(yield* offered(gil)).toEqual(['fair']);
				const answers = Effect.fn(function* (client: typeof ada, brandId: readonly unknown[]) {
					const filters: object = { brandId };
					const listing = { ...byName, filters };
					const { entries } = yield* client.PlanPage({ ...listing, after: null });
					return {
						ids: entries.map(({ record }) => record.id),
						count: yield* client.PlanCount({ search: '', filters }),
						tally: (yield* client.PlanTally({ search: '', filters, by: null })).count,
						last: yield* client.PlanLastPage({ ...listing, take: 5 })
					};
				});
				const nothing = { ids: [], count: 0, tally: 0, last: null };
				expect(yield* answers(ada, ['heist'])).toMatchObject({ ids: ['P-3', 'P-6'], count: 2 });
				for (const client of [gil, pia]) {
					expect(yield* answers(client, ['heist'])).toEqual(nothing);
					expect(yield* answers(client, ['nowhere'])).toEqual(nothing);
					expect(yield* answers(client, ['heist', null])).toEqual({
						ids: ['P-4', 'P-5', 'P-7'],
						count: 3,
						tally: 3,
						last: null
					});
				}
				expect(
					yield* failureOf(gil.PlanCount({ search: '', filters: { stage: ['draft'] } }))
				).toMatchObject({ _tag: 'FieldUnseen', field: 'stage' });
			})
		));

	test('a person who may not open the related records finds nothing by one of them', () =>
		run(
			Effect.gen(function* () {
				const { as, client } = yield* opened;
				const onWall = { search: '', filters: { shelfId: ['open'] } };
				expect(yield* client.ToolCount(onWall)).toBe(3);
				expect(yield* (yield* as('pia')).client.ToolCount(onWall)).toBe(0);
			})
		));

	test('known ids give their rows, also when the table lacks them, and nothing for one out of sight', () =>
		run(
			Effect.gen(function* () {
				const { context } = yield* opened;
				const reader = yield* openReader(context, Tools);
				const table = yield* openRows(context, Tools);
				const ids = ['saw', 'laser', 'nowhere', 'axe', 'saw', 'drill'];
				const shown = ['saw', 'axe', 'drill'];
				const complete = yield* reader.known(gil, { ids });
				expect(idsOf(complete)).toEqual(shown);
				yield* table.write(
					['saw', 'laser', 'axe'].map((id) => ({ id, row: null, stream: 'emptied', seq: 1 }))
				);
				expect(yield* reader.count(ada, everything)).toBe(1);
				const lacking = yield* reader.known(gil, { ids });
				expect(lacking.map(({ record }) => record)).toEqual(complete.map(({ record }) => record));
				expect(lacking.map(({ labels }) => labels)).toEqual(shown.map(() => ({ shelfId: 'Wall' })));
				expect(idsOf(yield* reader.known(ada, { ids }))).toEqual(['saw', 'laser', 'axe', 'drill']);
			})
		));

	test('a row that the table holds out of sight is not looked up in the older history', () =>
		run(
			Effect.gen(function* () {
				const { context } = yield* opened;
				const reader = yield* openReader(context, Tools);
				const table = yield* openRows(context, Tools);
				yield* table.write([
					{ id: 'saw', row: { ...row('saw'), secret: true }, stream: 'Tool/saw', seq: 9 }
				]);
				expect(yield* reader.known(gil, { ids: ['saw'] })).toEqual([]);
			})
		));

	test('a record that was removed is no known row', () =>
		run(
			Effect.gen(function* () {
				const { context } = yield* opened;
				const by = { id: 'ada', name: 'Ada' };
				const made = { id: 'old', label: 'Old gate', spare: false };
				const front = { id: 'front', label: 'Front door', spare: false };
				const removed = yield* Effect.flatMap(KeyRing, (ring) =>
					ring.import(
						'ring',
						[
							new KeyCut({ made, by }),
							new KeyCut({ made: front, by }),
							new KeyMelted({ made, by })
						],
						{ commandId: 'seed' }
					)
				).pipe(Effect.provide(context));
				yield* Effect.provide(Keys.projection.caughtUp(removed), context);
				const reader = yield* openReader(context, Keys);
				expect(idsOf(yield* reader.known(ada, { ids: ['old', 'front'] }))).toEqual(['front']);
			})
		));

	test('the right to the list alone gives a number, and each answer with a value needs both rights', () =>
		run(
			Effect.gen(function* () {
				const { context, client } = yield* opened;
				const { commits: atLeast } = yield* client.CreateLabel({ id: 'l', name: 'urgent' });
				yield* client.LabelCount(everything, { atLeast });
				const reader = yield* openReader(context, Labels);
				const listing = { ...everything, sort: { by: 'id', descending: false }, take: 25 };
				const withValues = (person: typeof ada | typeof pia | typeof kim) => [
					reader.page(person, { ...listing, after: null }),
					reader.lastPage(person, listing),
					reader.tally(person, { ...everything, by: null }),
					reader.after(person, { ...everything, id: null, take: 25 }),
					reader.known(person, { ids: ['l'] }),
					reader.known(person, { ids: ['nowhere'] }),
					reader.record(person, { id: 'l' }),
					reader.choices(person, { field: 'id', search: '' })
				];
				expect(yield* reader.count(pia, everything)).toBe(1);
				expect(yield* reader.count(ada, everything)).toBe(1);
				expect(idsOf(yield* reader.known(ada, { ids: ['l'] }))).toEqual(['l']);
				for (const person of [pia, kim])
					for (const call of withValues(person))
						expect(yield* failureOf<unknown, unknown, never>(call)).toMatchObject({
							_tag: 'RightMissing',
							resource: 'Labels'
						});
				expect(yield* failureOf(reader.count(kim, everything))).toMatchObject({
					_tag: 'RightMissing'
				});
			})
		));

	test('a person whom the middleware lets through and holds refuses gets no answer with a value', () =>
		run(
			Effect.gen(function* () {
				const { as } = yield* openWorkshop(
					yield* STORES[kind],
					Layer.merge(guardsLive, Layer.succeed(MaySeeShelves, identity))
				);
				const { client } = yield* as('ada');
				const { commits: atLeast } = yield* client.CreateLabel({ id: 'l', name: 'urgent' });
				const visitor = (yield* as('pia')).client;
				expect(yield* visitor.LabelCount(everything, { atLeast })).toBe(1);
				const listing = {
					...everything,
					sort: { by: 'id', descending: false },
					take: 25,
					after: null
				} as const;
				expect((yield* client.LabelPage(listing)).entries).toHaveLength(1);
				for (const call of [visitor.LabelPage(listing), visitor.LabelDetails({ id: 'l' })])
					expect(
						Exit.isFailure(yield* Effect.exit(Effect.asVoid<unknown, unknown, never>(call)))
					).toBe(true);
			}).pipe(Effect.provideService(References.MinimumLogLevel, 'None'))
		));

	test('a row by its id and a row after an id hold no value that is hidden from the person', () =>
		run(
			Effect.gen(function* () {
				const { context } = yield* opened;
				const reader = yield* openReader(context, Tools);
				const table = yield* openRows(context, Tools);
				yield* table.write([{ id: 'drill', row: null, stream: 'emptied', seq: 1 }]);
				const rowsFor = (person: typeof ada | typeof gil) =>
					Effect.map(
						Effect.all([
							reader.known(person, { ids: ['drill', 'saw'] }),
							reader.after(person, { ...everything, id: null, take: 25 })
						]),
						(rows) => rows.flat()
					);
				const hidden = yield* rowsFor(gil);
				expect(idsOf(hidden)).toEqual(['drill', 'saw', 'saw']);
				for (const { record, withheld } of hidden) {
					expect(Object.keys(record)).not.toContain('price');
					expect(withheld).toEqual(['price', 'supplier']);
				}
				expect(JSON.stringify(hidden)).not.toContain('Hartwell');
				expect((yield* rowsFor(ada))[0]?.record).toMatchObject({
					price: 40,
					supplier: 'Hartwell'
				});
			})
		));
});
