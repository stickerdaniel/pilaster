import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Layer from 'effect/Layer';
import * as Scope from 'effect/Scope';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import type { ImportAsked } from '#repo/core/internal';
import { layerPostgres } from './postgres.ts';
import { RecordStore } from './store.ts';
import { openPlaces } from './testing/erasing.ts';
import { askedOf, openFiles, rowOf, type Row } from './testing/files.ts';
import { layerOneProcess } from './testing/one-process.ts';
import { startPostgres } from './testing/postgres.ts';

const scope = Scope.makeUnsafe();
let postgres: Effect.Success<typeof startPostgres>;
beforeAll(async () => {
	postgres = await Effect.runPromise(Effect.provideService(startPostgres, Scope.Scope, scope));
}, 120_000);
afterAll(() => Effect.runPromise(Scope.close(scope, Exit.void)));

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

const losingTheFirstOutcome = () => {
	const sent: string[] = [];
	const meanwhile: Array<Effect.Effect<void>> = [];
	const layer = Layer.effect(
		RecordStore,
		Effect.map(RecordStore, (store) => {
			const sending: typeof store.runs.sending = (run, id, waits) => {
				sent.push(id);
				return store.runs.sending(run, id, waits);
			};
			const settle: typeof store.runs.settle = (run, lines) => {
				if (sent.length > 1) return store.runs.settle(run, lines);
				return lines.length === 0 ? Effect.void : (meanwhile.pop() ?? Effect.void);
			};
			const runs = new Proxy(store.runs, {
				get: (rows, method) => Reflect.get({ sending, settle }, method) ?? Reflect.get(rows, method)
			});
			return RecordStore.of({ ...store, runs });
		})
	);
	return { sent, meanwhile, layer };
};

const many = Array.from({ length: 51 }, (_, at) => `m${at}`);
const LISTS: ReadonlyArray<readonly [Row['values'][string], string | null, readonly string[]]> = [
	[['tin', 'oak'], null, ['hidden', 'tin', 'oak']],
	[['fir', 'oak'], null, ['oak', 'hidden', 'fir']],
	[['tin', 'tin'], null, ['hidden', 'tin']],
	[[], null, ['hidden']],
	[null, null, ['hidden']],
	['', null, ['hidden']],
	[many.slice(0, 48), null, ['hidden', ...many.slice(0, 48)]],
	[
		many.slice(0, 50),
		'Suppliers: This list holds at most 50, with those that you may not see.',
		['oak', 'hidden', 'fir']
	],
	[many, 'Suppliers: Enter a value with a length of at most 50.', ['oak', 'hidden', 'fir']],
	...['nobody', 'old', 'hidden', 'veiled'].map(
		(id) =>
			[
				['oak', id],
				'Suppliers: The record named here can no longer be chosen.',
				['oak', 'hidden', 'fir']
			] as const
	),
	['tin', 'Suppliers: Enter a valid suppliers.', ['oak', 'hidden', 'fir']]
];
const SAME = 1;

describe.each(['memory', 'Postgres'] as const)('a list of references in a file on %s', (kind) => {
	const open = Effect.fnUntraced(function* (
		around: Layer.Layer<RecordStore, never, RecordStore> = Layer.effect(RecordStore, RecordStore)
	) {
		const places = kind === 'memory' ? undefined : yield* openPlaces(postgres);
		const files = yield* openFiles(
			places
				? {
						store: Layer.provide(around, layerPostgres(places.database)),
						host: layerOneProcess.pipe(Layer.provide(places.database), Layer.orDie)
					}
				: { store: Layer.provide(around, RecordStore.layerMemory) }
		);
		const { ada, as, lacking, settled, ended } = files;
		const supplier = (id: string, secret = false) =>
			ada.CreateSupplier({ id, name: `Supplier ${id}`, secret });
		yield* Effect.forEach(['oak', 'fir', 'tin', 'old'], (id) => supplier(id));
		yield* Effect.forEach(['hidden', 'veiled'], (id) => supplier(id, true));
		yield* ada.ArchiveSupplier({ id: 'old' });
		lacking('bo', 'secrets');
		const bo = yield* as('bo');
		const box = {
			title: { en: 'Box', de: 'Kiste' },
			sizes: [],
			supplierIds: ['oak', 'hidden', 'fir']
		};
		const add = Effect.fnUntraced(function* (...ids: readonly string[]) {
			yield* Effect.forEach(ids, (id) => ada.CreateGiftSet({ id, name: id, ...box }));
			const rows = ids.map((id, at) => askedOf(at + 1, {}, { id, unread: ['supplierIds'] }));
			yield* settled(Effect.orDie(bo.PilasterImportCheck({ of: 'GiftSets', rows })), (found) =>
				found.every(({ record }) => (record?.['supplierIds'] as readonly string[])?.length === 2)
			);
		});
		const check = (rows: readonly ImportAsked[]) =>
			bo.PilasterImportCheck({ of: 'GiftSets', rows });
		const send = Effect.fnUntraced(function* (rows: readonly Row[]) {
			const id = 'import-gift-sets';
			const start = { file: 'sets.csv', columns: ['Name'], rows: rows.length, parts: 1 };
			yield* bo.GiftSetImport({ id, ...start, existing: 'change' });
			yield* bo.PilasterImportRows({ id, part: 0, rows });
			const answer = yield* ended(id, bo);
			const left = yield* bo.PilasterImportLeft({ id, after: null });
			return { answer, reasons: left.rows.map(({ line, reason }) => [line, reason] as const) };
		});
		const inside = (id: string) =>
			Effect.map(ada.GiftSetDetails({ id }), (found) => ({
				supplierIds: found?.record.supplierIds,
				events: found?.history.length
			}));
		return { ...files, bo, supplier, add, check, send, inside };
	});

	test('a row changes the references that its person sees, and gets the answers of a form', () =>
		run(
			Effect.gen(function* () {
				const { add, check, inside, send, supplier } = yield* open();
				yield* Effect.forEach(many, (id) => supplier(id), { concurrency: 10 });
				const ids = LISTS.map((_, at) => `box-${at}`);
				yield* add(...ids);
				const values = LISTS.map(([supplierIds]) => ({ supplierIds }));
				const checked = yield* check(
					values.map((values, at) => askedOf(at + 1, values, { id: ids[at] ?? '' }))
				);
				const reasons = LISTS.map(([, reason]) => reason);
				expect(checked.map(({ reason }) => reason)).toEqual(reasons);
				expect(checked.map(({ values }) => values)).toEqual(
					values.map((values, at) => (at === SAME ? {} : values))
				);
				expect(checked.map(({ record }) => record)).toEqual(
					ids.map(() => ({ supplierIds: ['oak', 'fir'] }))
				);
				const rows = checked.map(({ line, id, revision, met }, at) =>
					rowOf(line, values[at] ?? {}, { id, revision, met })
				);
				const { answer, reasons: left } = yield* send(rows);
				expect(answer.stands).toMatchObject({ how: 'done' });
				expect(left).toEqual(
					reasons.flatMap((reason, at) => (reason === null ? [] : [[at + 1, reason]]))
				);
				const found = yield* Effect.forEach(ids, inside);
				expect(found.map(({ supplierIds }) => supplierIds?.toSorted())).toEqual(
					LISTS.map(([, , ids]) => ids.toSorted())
				);
			})
		));

	test('a new record takes the list of its row, and an empty cell makes it empty', () =>
		run(
			Effect.gen(function* () {
				const { check, inside, send } = yield* open();
				const set = { name: 'Box', title: { en: 'Box', de: 'Kiste' }, sizes: [] };
				const lists = [['tin', 'oak'], ['tin', 'tin'], [], null, '', ['oak', 'veiled']];
				const values = lists.map((supplierIds) => ({ ...set, supplierIds }));
				const checked = yield* check(values.map((values, at) => askedOf(at + 1, values)));
				const refused = 'Suppliers: The record named here can no longer be chosen.';
				expect(checked.map(({ reason }) => reason)).toEqual([
					null,
					null,
					null,
					null,
					null,
					refused
				]);
				const { reasons } = yield* send(values.map((values, at) => rowOf(at + 1, values)));
				expect(reasons).toEqual([[6, refused]]);
				const found = yield* Effect.forEach([1, 2, 3, 4, 5], (line) => inside(`f1-${line}`));
				expect(found.map(({ supplierIds }) => supplierIds)).toEqual([
					['tin', 'oak'],
					['tin'],
					[],
					[],
					[]
				]);
			})
		));

	test('a reference that somebody added after the check stays, and only a row that would drop it stays out', () =>
		run(
			Effect.gen(function* () {
				const { ada, add, check, inside, send } = yield* open();
				yield* add('drops', 'has', 'other');
				const lists = [['oak'], ['oak', 'fir', 'tin'], ['oak', 'fir']];
				const checked = yield* check(
					['drops', 'has', 'other'].map((id, at) =>
						askedOf(at + 1, { name: 'New', supplierIds: lists[at] ?? [] }, { id })
					)
				);
				expect(checked.map(({ reason }) => reason)).toEqual([null, null, null]);
				expect(checked[2]?.values).toEqual({ name: 'New' });
				const changes = { supplierIds: { added: ['tin'], removed: [] } };
				for (const id of ['drops', 'has', 'other'])
					yield* ada.UpdateGiftSet({ id, revision: 1, changes });
				const { reasons } = yield* send(
					checked.map(({ line, id, revision, met, values }) =>
						rowOf(line, values, { id, revision, met })
					)
				);
				expect(reasons).toEqual([[1, 'Suppliers: Ada changed it meanwhile.']]);
				const all = ['oak', 'hidden', 'fir', 'tin'];
				expect(yield* Effect.forEach(['drops', 'has', 'other'], inside)).toEqual([
					{ supplierIds: all, events: 2 },
					{ supplierIds: all, events: 3 },
					{ supplierIds: all, events: 3 }
				]);
			})
		));

	test('a row whose outcome got lost after its save counts as done, and undoes no later change', () =>
		run(
			Effect.gen(function* () {
				const { sent, meanwhile, layer } = losingTheFirstOutcome();
				const { ada, add, inside, send } = yield* open(layer);
				yield* add('box');
				const changes = { supplierIds: { added: ['fir'], removed: [] } };
				meanwhile.push(
					Effect.orDie(Effect.asVoid(ada.UpdateGiftSet({ id: 'box', revision: 2, changes })))
				);
				const row = rowOf(1, { supplierIds: ['tin'] }, { id: 'box', revision: 1, met: ['box'] });
				const { answer } = yield* send([row]);
				expect(sent).toEqual(['box', 'box']);
				expect(answer).toMatchObject({ stands: { how: 'done' }, done: 1, leftOut: [] });
				expect(yield* inside('box')).toEqual({ supplierIds: ['hidden', 'tin', 'fir'], events: 3 });
			})
		));
});
