import * as Cause from 'effect/Cause';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Schedule from 'effect/Schedule';
import * as Schema from 'effect/Schema';
import * as Scope from 'effect/Scope';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { followedFrom } from './fitting.ts';
import { startPostgres } from './testing/postgres.ts';
import { openReleases } from './testing/releases.ts';

const scope = Scope.makeUnsafe();
const LONG = 120_000;
const OLD = {
	note: '',
	pieces: -1,
	tags: ['seaside'],
	kind: 'small',
	place: null,
	lines: [
		{ id: 'first', code: '' },
		{ id: 'second', code: 'B' }
	]
} as const;
const GOOD = { note: 'n', pieces: 2, tags: ['sea'], kind: 'big', place: null, lines: [] } as const;
const PLACE = { street: 'Quay 1', line2: '', postalCode: '', city: 'Kiel', country: 'DE' } as const;
const OLD_IDS = ['old', 'parts', 'list', 'call', 'shelve', 'drop', 'box'];
const IN_RUN = ['run-1', 'run-2'];
const IN_FILE = ['file-1', 'file-2'];
const AWAY = 'away';
const EMPTY = { note: '' };
const SENTENCES = {
	fields: 'Enter a value with a length of at least 1.',
	record: 'Each item needs a note.'
};
const LEFT_LINKS = {
	fields: [
		'good:b, wish: Enter a value with a length of at most 9.',
		'list:b, A check of the schema broke: TypeError: '
	],
	record: ['list:b, wish: Each supply needs a wish.']
};
const REASONS = {
	fields: /length of at least 1|Internal server error/,
	record: /Each item needs a note/
};
const everything = {
	search: '',
	filters: {},
	sort: { by: 'name', descending: false },
	after: null
} as const;

const patiently = <A, E>(read: Effect.Effect<A, E>, isDone: (found: A) => boolean) =>
	read.pipe(
		Effect.repeat({ until: isDone, schedule: Schedule.spaced('50 millis') }),
		Effect.timeout('10 seconds')
	);

const openOlder = Effect.fnUntraced(function* (
	postgres: Effect.Success<typeof startPostgres>,
	checks: 'fields' | 'record'
) {
	const serve = yield* openReleases(postgres);
	const { ada, made, stop } = yield* serve();
	for (const id of [...OLD_IDS, ...IN_RUN, ...IN_FILE, AWAY]) yield* made({ ...OLD, id, name: id });
	yield* made({ ...GOOD, id: 'good', name: 'good' });
	yield* ada.ArchiveItem({ id: AWAY });
	yield* ada.CreateBox({ id: 'b', name: 'b', itemId: 'box' });
	yield* ada.CreateCopy({ id: 'c', itemId: 'box' });
	const { reply } = yield* ada.AddSupply({ itemId: ['box', 'parts'], boxId: ['b'], wish: '' });
	const [link = ''] = reply.ids;
	yield* patiently(ada.SupplyDetails({ id: link }), (found) => found !== null);
	yield* patiently(ada.ItemDetails({ id: AWAY }), (found) => found?.record.archived === true);
	yield* stop;
	const next = yield* serve({ checks });
	const exported = next.ada.ItemExport({ ...everything, fields: ['note', 'pieces'] });
	yield* Effect.retry(exported, { schedule: Schedule.spaced('50 millis') });
	return { ...next, link };
});
type Older = Effect.Success<ReturnType<typeof openOlder>>;

let older: Older;
let strict: Older;
beforeAll(async () => {
	const postgres = await Effect.runPromise(
		Effect.provideService(startPostgres, Scope.Scope, scope)
	);
	[older, strict] = await Effect.runPromise(
		Effect.all([openOlder(postgres, 'fields'), openOlder(postgres, 'record')], {
			concurrency: 2
		}).pipe(Effect.provideService(Scope.Scope, scope))
	);
}, LONG);
afterAll(() => Effect.runPromise(Scope.close(scope, Exit.void)));

type Said = { readonly problems: ReadonlyArray<{ readonly fields: readonly string[] }> };
const saidTo = (asked: Effect.Effect<unknown, unknown>) =>
	Effect.runPromise(
		Effect.exit(asked).pipe(
			Effect.map((exit) => {
				if (Exit.isSuccess(exit)) return 'accepted';
				const failure = Cause.squash(exit.cause);
				return typeof failure === 'object' && failure !== null && 'problems' in failure
					? (failure as Said).problems
					: String(failure);
			})
		)
	);

describe.each(['fields', 'record'] as const)('after a stricter check of the %s', (checks) => {
	const shop = () => (checks === 'fields' ? older : strict);
	const stored = (id: string) =>
		Effect.map(shop().ada.ItemDetails({ id }), (found) => found?.record);

	test('an old record stays in the list, in each filter and in the export', () =>
		Effect.runPromise(
			Effect.gen(function* () {
				const { ada } = shop();
				const names = (asked: object) =>
					Effect.map(ada.ItemPage({ ...everything, take: 50, ...asked }), ({ entries }) =>
						entries.map(({ record }) => record.id)
					);
				const up = yield* names({ sort: { by: 'pieces', descending: false } });
				const down = yield* names({ sort: { by: 'pieces', descending: true } });
				expect([up.at(-1), down[0]]).toEqual(['good', 'good']);
				expect(yield* names({ filters: { tags: ['seaside'] } })).toContain('list');
				expect(yield* names({ filters: { tags: ['seaside'] } })).not.toContain('good');
				const { rows } = yield* ada.ItemExport({ ...everything, fields: ['note', 'pieces'] });
				expect(rows.find(({ record }) => record.id === 'list')?.record).toMatchObject({
					note: '',
					pieces: -1
				});
				const { figure } = yield* ada.ItemTally({
					search: '',
					filters: {},
					by: null,
					sum: 'pieces'
				});
				expect(figure?.now).toBe(-9);
			})
		));

	test('a person changes another field, and the old value stays', () =>
		Effect.runPromise(
			Effect.gen(function* () {
				const { ada } = shop();
				yield* ada.UpdateItem({ id: 'old', revision: 1, changes: { name: 'renamed' } });
				yield* ada.CallItem({ id: 'call', name: 'called' });
				const old = { note: '', pieces: -1, tags: ['seaside'], revision: 2 };
				yield* patiently(stored('old'), (found) => found?.name === 'renamed');
				yield* patiently(stored('call'), (found) => found?.name === 'called');
				expect(yield* stored('old')).toMatchObject(old);
				expect(yield* stored('call')).toMatchObject(old);
			})
		));

	test('a person archives, restores and deletes an old record', () =>
		Effect.runPromise(
			Effect.gen(function* () {
				const { ada } = shop();
				yield* ada.ArchiveItem({ id: 'shelve' });
				yield* ada.RestoreItem({ id: 'shelve' });
				yield* ada.RestoreItem({ id: AWAY });
				yield* ada.ArchiveItem({ id: 'drop' });
				yield* ada.DeleteItem({ id: 'drop' });
				yield* patiently(stored(AWAY), (found) => found?.archived === false);
				yield* patiently(ada.ItemDetails({ id: 'shelve' }), (found) => found?.history.length === 3);
				expect(yield* stored(AWAY)).toMatchObject({ note: '' });
				expect(yield* stored('shelve')).toMatchObject({ archived: false, note: '' });
				yield* patiently(ada.ItemDetails({ id: 'drop' }), (found) => found?.removed === true);
			})
		));

	test('a run works through the old records', () =>
		Effect.runPromise(
			Effect.gen(function* () {
				const { ada, ended } = shop();
				yield* ada.CallItemOnMany({ id: 'call', chosen: { ids: IN_RUN }, name: 'run' });
				expect(yield* ended('call')).toMatchObject({ stands: { how: 'done' }, done: 2 });
			})
		));

	test('an import reads the rows of old records', () =>
		Effect.runPromise(
			Effect.gen(function* () {
				const row = (line: number, id: string, values: Readonly<Record<string, string>>) => ({
					line,
					id,
					own: id,
					values,
					names: {},
					unread: []
				});
				const answers = yield* shop().ada.PilasterImportCheck({
					of: 'Items',
					rows: [
						row(2, 'file-1', { name: 'by file' }),
						row(3, 'file-2', { name: 'by file', note: '' }),
						row(4, 'good', { note: '' })
					]
				});
				expect(answers).toMatchObject([
					{ values: { name: 'by file' }, refusals: [] },
					{ values: { name: 'by file' }, refusals: [] },
					{ refusals: [{ fields: ['note'], text: SENTENCES[checks] }] }
				]);
			})
		));

	test.each([
		['creates a record', ({ ada }) => ada.CreateItem({ ...GOOD, note: '', id: 'n', name: 'n' })],
		['changes a field', ({ ada }) => ada.UpdateItem({ id: 'good', revision: 1, changes: EMPTY })],
		['runs an own action', ({ ada }) => ada.EmptyItem({ id: 'good', name: 'x' })],
		['runs one that names no refusal', ({ ada }) => ada.WipeItem({ id: 'good', name: 'x' })],
		[
			'brings a record with a script',
			({ here, ItemRecord }) => {
				const row = { ...GOOD, note: '', id: 'moved', name: 'moved', createdAt: 1 };
				const by = { commandId: 'move', by: { id: 'move', name: 'Move' } };
				return Effect.flatMap(here(ItemRecord.bring([row], by)), ({ left: [first] }) =>
					first ? Effect.fail(first) : Effect.void
				);
			}
		]
	] as ReadonlyArray<readonly [string, (shop: Older) => Effect.Effect<unknown, unknown>]>)(
		'nobody writes the value anew who %s',
		async (_, ask) => {
			const said = await saidTo(Effect.suspend(() => ask(shop())));
			expect(JSON.stringify(said)).toMatch(REASONS[checks]);
		}
	);

	test('a reference and a link keep an old record', () =>
		Effect.runPromise(
			Effect.gen(function* () {
				const { ada, link } = shop();
				yield* ada.UpdateBox({ id: 'b', revision: 1, changes: { name: 'bb' } });
				yield* ada.CreateBox({ id: 'b2', name: 'b2', itemId: 'list' });
				yield* ada.UpdateCopy({ id: 'c', revision: 1, changes: { itemId: 'box' } });
				yield* ada.RemoveSupply({ id: link });
			})
		));

	test('a script that brings a refused link writes none of them, and reads which one', () =>
		Effect.runPromise(
			Effect.gen(function* () {
				const { ada, here, link, SupplyRecord } = shop();
				const move = (...wishes: ReadonlyArray<readonly [item: string, wish: string]>) =>
					SupplyRecord.bring(
						wishes.map(([itemId, wish]) => ({ itemId, boxId: 'b', wish })),
						{ commandId: 'move' }
					);
				const failure = yield* Effect.exit(
					here(move(['call', 'now'], ['good', 'far too long'], ['list', '']))
				);
				const said = Exit.isFailure(failure) ? String(Cause.squash(failure.cause)) : '';
				const [told, ...left] = said.split('\n');
				expect(told).toBe('Error: The schema of Supply refuses these links:');
				expect(left).toEqual(LEFT_LINKS[checks].map((line) => expect.stringContaining(line)));
				expect(yield* ada.SupplyDetails({ id: 'call:b' })).toBeNull();
				yield* here(move(['parts', ''], ['call', 'now']));
				const ids = Effect.map(
					ada.SupplyPage({ ...everything, sort: { by: 'id', descending: false }, take: 5 }),
					({ entries }) => entries.map(({ record }) => record.id)
				);
				const found = yield* patiently(ids, (all) => all.includes('call:b'));
				expect(found.filter((id) => id !== link)).toEqual(['call:b', 'parts:b']);
			})
		));
});

test.each([
	['a person', ({ ada }) => ada.UpdateItem({ id: 'good', revision: 1, changes: { place: PLACE } })],
	['an own action', ({ ada }) => ada.PlaceItem({ id: 'good', place: PLACE })]
] as ReadonlyArray<readonly [string, (shop: Older) => Effect.Effect<unknown, unknown>]>)(
	'an address that %s writes has to fit the check of its whole field',
	async (_, ask) => {
		expect(await saidTo(Effect.suspend(() => ask(older)))).toEqual([
			{ fields: ['place'], text: 'Germany needs a postal code.' }
		]);
	}
);

test('a check that cannot read an old part lets the other parts change', () =>
	Effect.runPromise(
		Effect.gen(function* () {
			const { ada } = older;
			const changed = { second: { code: 'C' } };
			const lines = { added: [], changed, removed: [], order: ['first', 'second'], moved: false };
			yield* ada.UpdateItem({ id: 'parts', revision: 1, changes: { lines } });
			const { record } = yield* patiently(
				Effect.map(ada.ItemDetails({ id: 'parts' }), (found) => ({ record: found?.record })),
				({ record }) => record?.revision === 2
			);
			expect(record?.lines).toEqual([
				{ id: 'first', code: '' },
				{ id: 'second', code: 'C' }
			]);
			const sold = { ...lines, changed: { second: { code: 'x1' } } };
			const said = ada.UpdateItem({ id: 'parts', revision: 2, changes: { lines: sold } });
			expect(yield* Effect.flip(said)).toMatchObject({
				problems: [{ fields: ['lines.second'], text: 'X is not for sale.' }]
			});
		})
	));

const SECOND_B = {
	added: [{ id: 'third', code: 'B' }],
	changed: {},
	removed: [],
	order: ['first', 'second', 'third'],
	moved: false
} as const;
test.each([
	[
		'a person',
		({ ada }) => ada.UpdateItem({ id: 'list', revision: 1, changes: { lines: SECOND_B } })
	],
	['an own action', ({ ada }) => ada.AddLine({ id: 'list', code: 'B' })]
] as ReadonlyArray<readonly [string, (shop: Older) => Effect.Effect<unknown, unknown>]>)(
	'a list with an old part keeps its other check when %s writes',
	async (_, ask) => {
		expect(await saidTo(Effect.suspend(() => ask(older)))).toEqual([
			{ fields: ['lines'], text: 'Name each code only once.' }
		]);
	}
);

test('a copy does not take an old value that its own field refuses today', async () => {
	expect(await saidTo(older.ada.CreateCopy({ id: 'c2', itemId: 'list' }))).toEqual([
		{ fields: ['itemId'], text: 'Note does not take the value of this Item. Choose another one.' }
	]);
});

test('the log tells a developer which command puts a refused value into a field', async () => {
	await saidTo(older.ada.WipeItem({ id: 'good', name: 'x' }));
	expect(older.told.join('\n')).toContain(
		'WipeItem puts a value in note of Item that its schema refuses.'
	);
});

test('the choices of a field follow an old value, and never one of another type', () => {
	const Boat = Schema.Struct({
		id: Schema.String,
		crew: Schema.Int.check(Schema.isGreaterThan(0)),
		berthId: Schema.String
	});
	expect(followedFrom(Boat, 'berthId', { crew: 0 })).toEqual({ crew: 0 });
	expect(followedFrom(Boat, 'berthId', { crew: '0' })).toEqual({});
});
