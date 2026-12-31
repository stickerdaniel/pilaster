import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Layer from 'effect/Layer';
import * as Scope from 'effect/Scope';
import { SqlClient } from 'effect/sql/SqlClient';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import type { SavedView, TeamChange, TeamView } from '#repo/core/internal';
import { layerPostgres } from './postgres.ts';
import { BREAKS, LENS_BREAKS, openBazaar } from './testing/bazaar.ts';
import { oneProcessWith, type Seams } from './testing/one-process.ts';
import { startPostgres } from './testing/postgres.ts';

const scope = Scope.makeUnsafe();
let postgres: Effect.Success<typeof startPostgres>;
beforeAll(async () => {
	postgres = await Effect.runPromise(Effect.provideService(startPostgres, Scope.Scope, scope));
}, 120_000);
afterAll(() => Effect.runPromise(Scope.close(scope, Exit.void)));

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

type Bazaar = Effect.Success<ReturnType<typeof openBazaar>>;
type Client = Bazaar['ada'];

const PLAIN: SavedView = {
	id: 'v1',
	name: 'On sale',
	resource: 'Products',
	search: 'lamp',
	filters: { state: ['onSale'] },
	sort: { by: 'name', descending: true },
	columns: ['name', 'state']
};
const COSTLY: SavedView = { ...PLAIN, filters: { state: ['onSale'], cost: [{ from: 4711 }] } };

const send = (client: Client, change: TeamChange) => client.PilasterShareViews({ change });
const keep = (client: Client, view: Partial<SavedView> = {}, replaces: number | null = null) =>
	send(client, { _tag: 'KeepView', view: { ...PLAIN, ...view }, replaces });
const drop = (client: Client, replaces: number, view: Partial<SavedView> = {}) => {
	const { id, resource, lens } = { ...PLAIN, ...view };
	const place = { id, resource, ...(lens !== undefined && { lens }) };
	return send(client, { _tag: 'DropView', view: place, replaces });
};
const told = <A, E>(ask: Effect.Effect<A, E>) =>
	Effect.map(Effect.flip(ask), (failure) => JSON.parse(JSON.stringify(failure)) as unknown);
const teamFor = (client: Client, team: string | null = null) =>
	Effect.map(client.PilasterPulse({ desk: null, team }), (pulse) => pulse.team);
const viewsFor = (client: Client) =>
	Effect.map(teamFor(client), (team): readonly TeamView[] => team?.views ?? []);
const viewFor = (client: Client, id = 'v1') =>
	Effect.map(viewsFor(client), (views) => views.find((view) => view.id === id));
const versionOf = (client: Client, id = 'v1') =>
	Effect.map(viewFor(client, id), (view) => view?.version ?? 0);

const NOT_SHARED = { _tag: 'PilasterMayNotShare' };
const CLOSED = { _tag: 'PilasterViewClosed' };

const openPostgres = Effect.fn(function* (seams: Partial<Seams> = {}) {
	const { client } = yield* postgres.emptyDatabase;
	const context = yield* Layer.build(client);
	const database: typeof client = Layer.succeedContext(context);
	const sql = Context.get(context, SqlClient);
	const bazaar = yield* openBazaar({
		store: layerPostgres(database),
		host: oneProcessWith(seams).pipe(Layer.provide(database), Layer.orDie)
	});
	const linesOf = (text: string) =>
		Effect.gen(function* () {
			const tables = yield* sql<{ name: string }>`SELECT tablename AS name FROM pg_tables
				WHERE schemaname = current_schema()`;
			const found = yield* Effect.forEach(tables, ({ name }) =>
				Effect.map(
					sql<{ text: string }>`SELECT line::text AS text FROM ${sql(name)} AS line
						WHERE line::text LIKE ${`%${text}%`}`,
					(lines) => lines.map((line) => `${name}: ${line.text}`)
				)
			);
			return found.flat();
		});
	const isNowhere = (text: string, isExpected: (line: string) => boolean = () => false) =>
		Effect.gen(function* () {
			const left = Effect.map(linesOf(text), (lines) => lines.filter((line) => !isExpected(line)));
			const end = Date.now() + 30_000;
			while ((yield* left).length > 0 && Date.now() < end) yield* Effect.sleep('20 millis');
			expect(yield* left).toEqual([]);
		});
	return { ...bazaar, linesOf, isNowhere };
});

describe.each([
	['memory', Effect.suspend(() => openBazaar())],
	['Postgres', Effect.suspend((): Effect.Effect<Bazaar, unknown, Scope.Scope> => openPostgres())]
] as const)('a view of the team in %s', (_, open) => {
	test('opens for everybody who may open the list as it was saved, with who saved it and when', () =>
		run(
			Effect.gen(function* () {
				const { ada, ben, cem } = yield* open;
				const before = Date.now();
				yield* keep(ada);
				const view = {
					...PLAIN,
					version: expect.any(Number),
					savedBy: 'Ada Lovelace',
					savedAt: expect.any(Number),
					closedFilters: [],
					hasGoneParts: false
				};
				expect(yield* viewsFor(ben)).toEqual([{ ...view, mayChange: false }]);
				expect(yield* viewsFor(cem)).toEqual([{ ...view, mayChange: true }]);
				expect(yield* viewsFor(ada)).toEqual(yield* viewsFor(cem));
				const { savedAt = 0 } = (yield* viewFor(ben)) ?? {};
				expect(savedAt).toBeGreaterThanOrEqual(before - 1);
				expect(savedAt).toBeLessThanOrEqual(Date.now() + 1);
			})
		));

	test('comes once after each change, and not at all to a tab that does not ask', () =>
		run(
			Effect.gen(function* () {
				const { ada, ben } = yield* open;
				yield* keep(ada);
				const first = yield* teamFor(ben);
				expect(yield* teamFor(ben, first?.revision)).toBeNull();
				yield* keep(ada, { name: 'Sold' }, yield* versionOf(ada));
				expect(yield* teamFor(ben, first?.revision)).toMatchObject({ views: [{ name: 'Sold' }] });
				expect(yield* ben.PilasterPulse({ desk: null })).not.toHaveProperty('team');
			})
		));

	test('is refused in one way to a person who may only read, whether it exists or not', () =>
		run(
			Effect.gen(function* () {
				const { ada, ben, team } = yield* open;
				yield* keep(ada);
				const held = yield* team;
				const version = yield* versionOf(ada);
				for (const ask of [
					keep(ben, { id: 'new' }),
					keep(ben, { name: 'Mine' }, version),
					keep(ben, { resource: 'Secrets' }, version),
					drop(ben, version),
					drop(ben, version, { id: 'nobody-has-this' }),
					drop(ben, version, { resource: 'NoSuchList' })
				])
					expect(yield* told(ask)).toEqual(NOT_SHARED);
				expect(yield* team).toEqual(held);
			})
		));

	test('stays where it is when a person moves it to a list whose records they may not change', () =>
		run(
			Effect.gen(function* () {
				const { ada, cem, team } = yield* open;
				yield* keep(ada);
				const held = yield* team;
				const version = yield* versionOf(ada);
				const moved = { resource: 'Suppliers', search: '', filters: {}, sort: null, columns: [] };
				expect(yield* told(keep(ada, moved, version))).toEqual(NOT_SHARED);
				expect(yield* told(keep(cem, moved, version))).toEqual({
					_tag: 'PilasterViewChanged',
					view: null
				});
				expect(yield* team).toEqual(held);
			})
		));

	test('is absent for a person who may not open its list, and one who guesses it learns nothing', () =>
		run(
			Effect.gen(function* () {
				const { ada, bo, people } = yield* open;
				yield* keep(ada);
				const version = yield* versionOf(ada);
				const answer = yield* bo.PilasterPulse({ desk: null, team: null });
				expect(answer.team?.views).toEqual([]);
				expect(JSON.stringify(answer)).not.toContain('Products');
				const there = yield* told(drop(bo, version));
				expect(there).toEqual(NOT_SHARED);
				expect(yield* told(drop(bo, version, { id: 'nobody-has-this' }))).toEqual(there);
				const reader = people.get('u-bo-74');
				if (!reader) throw new Error('Bo is missing');
				people.set(reader.id, { ...reader, lacks: ['MayOpen'] });
				expect(yield* viewsFor(bo)).toEqual([]);
				people.set(reader.id, { ...reader, lacks: [] });
				expect(yield* viewsFor(bo)).toHaveLength(1);
			})
		));

	test('of two people who save it at once one is taken, and the other reads the view of the first', () =>
		run(
			Effect.gen(function* () {
				const { ada, cem } = yield* open;
				yield* keep(ada);
				const version = yield* versionOf(ada);
				const answers = yield* Effect.all(
					[
						Effect.exit(keep(ada, { name: 'By Ada' }, version)),
						Effect.exit(keep(cem, { name: 'By Cem' }, version))
					],
					{ concurrency: 'unbounded' }
				);
				expect(answers.filter(Exit.isSuccess)).toHaveLength(1);
				const [loser, other] = Exit.isSuccess(answers[0]) ? [cem, 'By Cem'] : [ada, 'By Ada'];
				const now = yield* viewFor(loser);
				expect(now?.name).not.toBe(other);
				expect(yield* told(keep(loser, { name: other }, version))).toEqual({
					_tag: 'PilasterViewChanged',
					view: now
				});
				yield* keep(loser, { id: 'v2', name: other });
				expect((yield* viewsFor(ada)).map(({ name }) => name).sort()).toEqual(['By Ada', 'By Cem']);
			})
		));

	test('without the part that is closed to a person, who can neither change nor remove it', () =>
		run(
			Effect.gen(function* () {
				const { ada, ben, cem, team } = yield* open;
				yield* keep(ada, COSTLY);
				const held = yield* team;
				const version = yield* versionOf(ada);
				for (const client of [ben, cem]) {
					const answer = yield* viewFor(client);
					expect(answer).toMatchObject({
						filters: { state: ['onSale'] },
						closedFilters: ['cost'],
						hasGoneParts: false,
						mayChange: false
					});
					expect(JSON.stringify(answer)).not.toContain('4711');
				}
				for (const ask of [
					keep(cem, {}, version),
					keep(cem, { name: 'Renamed' }, version),
					keep(cem, {}, version - 1),
					drop(cem, version),
					drop(cem, version - 1)
				])
					expect(yield* told(ask)).toEqual(CLOSED);
				expect(yield* team).toEqual(held);
				yield* keep(cem, { id: 'v2', name: 'Without the cost' });
				expect((yield* viewFor(ada))?.filters).toEqual(COSTLY.filters);
			})
		));

	test('keeps a hidden sort, column and search to itself, and a person without them changes nothing', () =>
		run(
			Effect.gen(function* () {
				const { ada, cem, people } = yield* open;
				yield* keep(ada, { id: 'sort', sort: { by: 'cost', descending: false } });
				yield* keep(ada, { id: 'column', columns: ['name', 'cost'] });
				yield* keep(ada, { id: 'search', sort: null, columns: ['state'] });
				const views = yield* viewsFor(cem);
				expect(JSON.stringify(views)).not.toContain('cost');
				expect(views).toMatchObject([
					{ id: 'sort', sort: null, mayChange: false },
					{ id: 'column', columns: ['name'], mayChange: false },
					{ id: 'search', search: 'lamp', mayChange: true }
				]);
				for (const { id, version } of views.slice(0, 2)) {
					expect(yield* told(keep(cem, { id }, version))).toEqual(CLOSED);
					expect(yield* told(drop(cem, version, { id }))).toEqual(CLOSED);
				}
				const reader = people.get('u-cem-73');
				if (!reader) throw new Error('Cem is missing');
				people.set(reader.id, { ...reader, hidden: ['cost', 'name'] });
				const search = yield* viewFor(cem, 'search');
				expect(search).toMatchObject({ search: '', mayChange: false });
				expect(yield* told(drop(cem, search?.version ?? 0, { id: 'search' }))).toEqual(CLOSED);
			})
		));

	test('is refused alike with a field that is closed to its author and with one that no list has', () =>
		run(
			Effect.gen(function* () {
				const { cem, team } = yield* open;
				for (const [view, field] of [
					[{ filters: { cost: [1] } }, 'cost'],
					[{ filters: { nothing: [1] } }, 'nothing'],
					[{ sort: { by: 'cost', descending: true } }, 'cost'],
					[{ sort: { by: 'nothing', descending: true } }, 'nothing'],
					[{ columns: ['cost'] }, 'cost'],
					[{ columns: ['nothing'] }, 'nothing']
				] as const)
					expect(yield* told(keep(cem, view))).toEqual({ _tag: 'FieldUnseen', field });
				expect((yield* team).views).toEqual([]);
			})
		));

	test('of a lens stands for the people who may use the lens, and for nobody else', () =>
		run(
			Effect.gen(function* () {
				const { ada, cem, people } = yield* open;
				const lens = { lens: 'Drafts', filters: {}, sort: null };
				yield* keep(ada, lens);
				const version = yield* versionOf(ada);
				expect(yield* viewsFor(cem)).toMatchObject([{ lens: 'Drafts', mayChange: true }]);
				const reader = people.get('u-cem-73');
				if (!reader) throw new Error('Cem is missing');
				people.set(reader.id, { ...reader, lacks: ['MaySeeDrafts'] });
				expect(yield* viewsFor(cem)).toEqual([]);
				expect(yield* told(drop(cem, version, lens))).toEqual(NOT_SHARED);
				expect(yield* told(keep(cem, lens, version))).toEqual(NOT_SHARED);
				expect(yield* told(keep(ada, { ...lens, lens: 'Nothing' }))).toEqual(NOT_SHARED);
			})
		));

	test('has a new version after it was removed and came back, so an old tab replaces nothing', () =>
		run(
			Effect.gen(function* () {
				const { ada, cem } = yield* open;
				yield* keep(ada);
				const first = yield* versionOf(cem);
				yield* keep(ada, { name: 'Second' }, first);
				yield* drop(ada, yield* versionOf(ada));
				expect(yield* viewsFor(cem)).toEqual([]);
				expect(yield* told(keep(cem, { name: 'Old tab' }, first))).toEqual({
					_tag: 'PilasterViewChanged',
					view: null
				});
				yield* keep(ada, { name: 'Second' });
				const back = yield* viewFor(ada);
				for (const ask of [keep(cem, { name: 'Old tab' }, first), drop(cem, first)])
					expect(yield* told(ask)).toEqual({ _tag: 'PilasterViewChanged', view: back });
				expect(back).toMatchObject({ name: 'Second' });
			})
		));

	test('stands once after a second try, and a removal that is sent again is taken', () =>
		run(
			Effect.gen(function* () {
				const { ada, cem, team } = yield* open;
				yield* ada.PilasterArrange({
					id: 'u-ada-71',
					changes: [{ _tag: 'KeepView', view: PLAIN }]
				});
				yield* keep(ada);
				const held = yield* team;
				yield* keep(ada);
				yield* keep(cem);
				expect(yield* team).toEqual(held);
				const { desk } = yield* ada.PilasterPulse({ desk: null });
				expect(desk?.views).toEqual([PLAIN]);
				const version = yield* versionOf(ada);
				yield* drop(ada, version);
				yield* drop(ada, version);
				expect((yield* team).views).toEqual([]);
			})
		));

	test('is refused with a sentence once 200 stand, and a change of one of them is taken', () =>
		run(
			Effect.gen(function* () {
				const { ada, team } = yield* open;
				yield* Effect.forEach(
					Array.from({ length: 200 }, (_, at) => `v${at}`),
					(id) => keep(ada, { id }),
					{ concurrency: 10, discard: true }
				);
				expect(yield* told(keep(ada, { id: 'v200' }))).toEqual({
					_tag: 'PilasterTeamFull',
					reason: 'A panel holds at most 200 shared views. Remove one first'
				});
				yield* keep(ada, { id: 'v7', name: 'Seven' }, yield* versionOf(ada, 'v7'));
				yield* drop(ada, yield* versionOf(ada, 'v8'), { id: 'v8' });
				yield* keep(ada, { id: 'v200' });
				expect((yield* team).views).toHaveLength(200);
			})
		));

	test('loses the name of a person who was forgotten, each time, and stays for the others', () =>
		run(
			Effect.gen(function* () {
				const { ada, cem, dee, forget } = yield* open;
				yield* keep(cem, { id: 'other' });
				for (const id of ['v1', 'v2']) {
					yield* keep(ada, { id });
					const version = yield* versionOf(ada, id);
					yield* forget('u-ada-71');
					expect(yield* viewFor(dee, id)).toMatchObject({
						savedBy: null,
						version,
						mayChange: true
					});
					expect(yield* viewFor(dee, 'other')).toMatchObject({ savedBy: 'Cem Aydin' });
				}
			})
		));
});

test.each([
	['Suppliers', 'whose records a person may change without the right that it names', 'ada', false],
	['Suppliers', 'with the right that it names', 'dee', true],
	['Secrets', 'that shares no views', 'dee', false],
	['Notes', 'without a generated update', 'dee', false]
] as const)('the list %s, %s: %s shares a view: %s', (resource, _, who, isShared) =>
	run(
		Effect.gen(function* () {
			const bazaar = yield* openBazaar();
			const view = { resource, search: '', filters: {}, sort: null, columns: [] };
			const answer = yield* Effect.exit(keep(bazaar[who], view));
			expect(Exit.isSuccess(answer)).toBe(isShared);
			expect((yield* bazaar.team).views).toHaveLength(isShared ? 1 : 0);
		})
	)
);

test('a field that is hidden in some records closes a filter and keeps its column', () =>
	run(
		Effect.gen(function* () {
			const { ada, cem, people } = yield* openBazaar();
			const reader = people.get('u-cem-73');
			if (!reader) throw new Error('Cem is missing');
			people.set(reader.id, { ...reader, hidden: ['serial'] });
			yield* keep(ada, { id: 'filter', filters: { serial: [{ contains: 'S-4711' }] } });
			yield* keep(ada, { id: 'column', columns: ['serial'] });
			const views = yield* viewsFor(cem);
			expect(views).toMatchObject([
				{ filters: {}, closedFilters: ['serial'], mayChange: false },
				{ columns: ['serial'], mayChange: true }
			]);
			expect(JSON.stringify(views)).not.toContain('4711');
		})
	));

test('a shared view names the choice to a person who may see it, and only the closed filter to another', () =>
	run(
		Effect.gen(function* () {
			const { ada, cem } = yield* openBazaar();
			yield* keep(ada, { filters: { state: ['onSale'], Offer: ['gift'] } });
			expect(yield* viewFor(ada)).toMatchObject({
				filters: { state: ['onSale'], Offer: ['gift'] },
				closedFilters: [],
				mayChange: true
			});
			const answer = yield* viewFor(cem);
			expect(answer).toMatchObject({
				filters: { state: ['onSale'] },
				closedFilters: ['Offer'],
				mayChange: false
			});
			expect(JSON.stringify(answer)).not.toContain('gift');
			expect(yield* told(keep(cem, { id: 'v2', filters: { Offer: ['stock'] } }))).toEqual({
				_tag: 'FieldUnseen',
				field: 'Offer'
			});
		})
	));

const GONE: ReadonlyArray<readonly [string, Partial<SavedView>]> = [
	['a list that the panel no longer has', { resource: 'Gone' }],
	['a lens that the list no longer has', { lens: 'Gone' }],
	['a list that no longer shares views', { resource: 'Secrets' }]
];

test.each(GONE)('a view of %s is told to nobody, and leaves room for 200 others', (_, place) =>
	run(
		Effect.gen(function* () {
			const { dee, keptBefore } = yield* openBazaar();
			const views = Array.from({ length: 200 }, (__, at) => ({ ...PLAIN, ...place, id: `v${at}` }));
			yield* keptBefore(views);
			expect(yield* viewsFor(dee)).toEqual([]);
			expect(yield* told(drop(dee, 1, { ...place, id: 'v0' }))).toEqual(NOT_SHARED);
			yield* keep(dee);
			expect(yield* viewsFor(dee)).toMatchObject([{ id: 'v1', resource: 'Products' }]);
		})
	)
);

test.each([
	['a list', BREAKS, {}],
	['a lens', LENS_BREAKS, { lens: 'Drafts' }]
] as const)('%s whose rule throws closes its own views, and the others stay', (_, broken, place) =>
	run(
		Effect.gen(function* () {
			const { dee, people } = yield* openBazaar();
			yield* keep(dee, { ...place, id: 'broken', filters: {} });
			const other = { search: '', filters: {}, sort: null, columns: [], resource: 'Suppliers' };
			yield* keep(dee, { ...other, id: 'other' });
			const reader = people.get('u-dee-75');
			if (!reader) throw new Error('Dee is missing');
			people.set(reader.id, { ...reader, hidden: [broken] });
			expect(yield* viewsFor(dee)).toMatchObject([{ id: 'other' }]);
			people.set(reader.id, reader);
			expect(yield* viewsFor(dee)).toHaveLength(2);
		})
	)
);

test('a lens whose rule throws refuses a change like one that is closed', () =>
	run(
		Effect.gen(function* () {
			const { dee, people } = yield* openBazaar();
			const lens = { lens: 'Drafts', filters: {} };
			yield* keep(dee, lens);
			const version = yield* versionOf(dee);
			const reader = people.get('u-dee-75');
			if (!reader) throw new Error('Dee is missing');
			people.set(reader.id, { ...reader, hidden: [LENS_BREAKS] });
			expect(yield* told(drop(dee, version, lens))).toEqual(NOT_SHARED);
		})
	));

test.each([
	['give no answer', Effect.never],
	['fail', Effect.die('The team is away')]
] as const)('leaves the rest of the pulse whole when the views of the team %s', (_, away) =>
	run(
		Effect.gen(function* () {
			let isAway = false;
			const { ada, ben } = yield* openPostgres({
				hold: (object) =>
					Effect.suspend(() => (isAway && object.includes('PilasterTeam') ? away : Effect.void))
			});
			yield* keep(ada);
			const change = { _tag: 'Pin', entry: 'Products', before: null } as const;
			yield* ben.PilasterArrange({ id: 'u-ben-72', changes: [change] });
			isAway = true;
			const answer = yield* Effect.timeout(
				ben.PilasterPulse({ desk: null, team: null }),
				'10 seconds'
			);
			expect(answer).toMatchObject({ runs: [], desk: { pins: ['Products'] } });
			expect(answer).not.toHaveProperty('team');
			isAway = false;
			expect(yield* viewsFor(ben)).toHaveLength(1);
		})
	)
);

const isOfOwnStream = (line: string) => /Pilaster(Desk|NoticeMarks)/.test(line);

describe('the database of the team', () => {
	test('has no text of a view that was removed or saved again', () =>
		run(
			Effect.gen(function* () {
				const { ada, isNowhere, linesOf } = yield* openPostgres();
				yield* keep(ada, { search: 'EarlierText' });
				expect(yield* linesOf('EarlierText')).not.toEqual([]);
				yield* keep(ada, { search: 'LaterText' }, yield* versionOf(ada));
				yield* isNowhere('EarlierText');
				expect(yield* linesOf('LaterText')).not.toEqual([]);
				yield* drop(ada, yield* versionOf(ada));
				yield* isNowhere('LaterText');
			})
		));

	test('has no view with the name of a person as soon as they are forgotten', () =>
		run(
			Effect.gen(function* () {
				const { ada, forget, isNowhere, linesOf } = yield* openPostgres();
				yield* keep(ada);
				yield* isNowhere('Ada Lovelace', (line) => !line.includes('PilasterTeamArranged'));
				const ofViews = Effect.map(linesOf('Ada Lovelace'), (lines) =>
					lines.filter((line) => line.includes('PilasterTeam'))
				);
				expect(yield* ofViews).not.toEqual([]);
				yield* forget('u-ada-71');
				expect(yield* ofViews).toEqual([]);
			})
		));

	test('has neither the id nor the name of a person who was forgotten outside the keys of their empty desk and marks, a refused save included', () =>
		run(
			Effect.gen(function* () {
				const { ada, cem, forget, isNowhere, linesOf, team } = yield* openPostgres();
				yield* keep(ada);
				yield* told(keep(cem, { name: 'Late' }, 99));
				expect(yield* linesOf('Ada Lovelace')).not.toEqual([]);
				yield* forget('u-ada-71');
				yield* isNowhere('Ada Lovelace');
				yield* isNowhere('u-ada-71', isOfOwnStream);
				expect((yield* team).views).toMatchObject([{ id: 'v1', by: null }]);
			})
		));

	test('has no text of the views that a developer forgets, also of a list that is gone', () =>
		run(
			Effect.gen(function* () {
				const { ada, dee, forgetViews, isNowhere, keptBefore, linesOf, team } =
					yield* openPostgres();
				const gone = { ...PLAIN, resource: 'Gone', search: 'GoneText' };
				yield* keptBefore([gone, { ...gone, id: 'v2', lens: 'Old' }]);
				yield* keep(ada, { search: 'FirstText' });
				yield* keep(ada, { id: 'v3', search: 'KeptText' });
				yield* isNowhere('Text', (line) => !line.includes('PilasterTeamArranged'));
				expect(yield* linesOf('GoneText')).not.toEqual([]);
				expect(yield* forgetViews(({ resource }) => resource === 'Gone')).toBe(2);
				expect(yield* linesOf('GoneText')).toEqual([]);
				expect((yield* team).views).toHaveLength(2);
				const isOfAda = ({ savedBy, search }: { savedBy: string | null; search: string }) =>
					savedBy === 'Ada Lovelace' && search.includes('First');
				expect(yield* forgetViews(isOfAda)).toBe(1);
				expect(yield* linesOf('FirstText')).toEqual([]);
				expect(yield* forgetViews(isOfAda)).toBe(0);
				expect(yield* viewsFor(dee)).toMatchObject([{ id: 'v3', search: 'KeptText' }]);
			})
		));
});
