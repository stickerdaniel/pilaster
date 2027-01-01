import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import * as Schedule from 'effect/Schedule';
import * as Schema from 'effect/Schema';
import * as Scope from 'effect/Scope';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import * as Admin from '#repo/core/internal';
import { RecordMissing, RecordStore, snapshotOf } from './index.ts';
import { startPostgres } from './testing/postgres.ts';
import { openProducts, type Session } from './testing/products.ts';
import { carry, guardsLive, MayBorrow, Records, SignedIn } from './testing/workshop.ts';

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

interface Size {
	readonly id: string;
	readonly name: string;
	readonly price: number | null;
	readonly cost: number | null;
	readonly note: { readonly en: string; readonly de: string };
	readonly millId: string | null;
}
const size = (id: string, price: number | null = 10): Size => ({
	id,
	name: id.toUpperCase(),
	price,
	cost: null,
	note: { en: '', de: '' },
	millId: null
});
const [s, m, l] = [size('s'), size('m'), size('l')];
const shirt = { id: 'shirt', name: 'Shirt', sizes: [s, m, l], labels: [] };

const sending =
	(before: readonly Size[]) =>
	({ client }: Session, revision: number, after: readonly Size[]) =>
		client.UpdateProduct({
			id: 'shirt',
			revision,
			changes: { sizes: Admin.partsChange(before, after) }
		});
const send = sending(shirt.sizes);

const readOf = Effect.fn(function* (
	{ client, products }: Session,
	atLeast: Parameters<Session['client']['ProductDetails']>[1] extends infer Asked
		? Extract<Asked, object> extends { readonly atLeast?: infer Commits }
			? Commits
			: never
		: never
) {
	yield* client.ProductDetails({ id: 'shirt' }, { atLeast } as never);
	return Option.getOrThrow(yield* products.get('shirt'));
});

const sizesOf = ({ record }: { readonly record: { readonly sizes?: readonly Size[] } }) =>
	record.sizes ?? [];

describe.each(Object.entries(STORES))('parts in %s', (_, store) => {
	test('two people change one record, and both changes stay', () =>
		run(
			Effect.gen(function* () {
				const { ada, bo } = yield* openProducts(yield* store);
				yield* ada.client.CreateProduct(shirt);
				yield* send(ada, 1, [s, { ...m, price: 11, note: { en: '', de: 'Mittel' } }, l]);
				const { commits } = yield* send(bo, 1, [
					l,
					s,
					size('new'),
					{ ...m, name: 'Medium', note: { en: 'Middle', de: '' } }
				]);
				expect(sizesOf(yield* readOf(ada, commits))).toEqual([
					l,
					s,
					size('new'),
					{ ...m, name: 'Medium', price: 11, note: { en: 'Middle', de: 'Mittel' } }
				]);
			})
		));

	test('the page and the list hold 200 parts in their order', () =>
		run(
			Effect.gen(function* () {
				const { ada } = yield* openProducts(yield* store);
				const many = Array.from({ length: 200 }, (_, index) => ({
					...size(`size-${199 - index}`, index),
					cost: 0,
					note: { en: 'Fits\0 all', de: 'Passt \u{1F9F5}' }
				})).map((each) => (each.price === 13 ? { ...each, price: 13.5 } : each));
				yield* ada.client.CreateProduct({ ...shirt, sizes: [] });
				const from = performance.now();
				const { commits } = yield* sending([])(ada, 1, many);
				const took = performance.now() - from;
				const found = yield* readOf(ada, commits);
				expect(sizesOf(found)).toEqual(many);
				const listed = yield* ada.client.ProductPage(
					{
						search: 'shirt',
						filters: {},
						sort: { by: 'id', descending: false },
						take: 5,
						after: null
					},
					{ atLeast: commits }
				);
				expect(listed.entries.map(({ record }) => record.sizes)).toEqual([many]);
				const bytes = JSON.stringify(found.record).length;
				console.log(`200 parts: ${bytes} bytes in an event, ${took.toFixed(0)} ms to save`);
			})
		));
});

test('each conflict names the part, and the values of the first person stay', () =>
	run(
		Effect.gen(function* () {
			const { ada, bo } = yield* openProducts();
			yield* ada.client.CreateProduct(shirt);
			yield* send(ada, 1, [l, { ...m, price: 11, note: { en: '', de: 'Mittel' } }]);
			const refused = (after: readonly Size[]) =>
				Effect.map(Effect.flip(send(bo, 1, after)), (failure) =>
					failure._tag === 'ChangedMeanwhile' ? failure.changes : failure
				);
			const by = { by: 'Ada', revision: 2 };
			expect(yield* refused([s, { ...m, price: 12 }, l])).toEqual([
				{ field: 'sizes.m.price', ...by }
			]);
			expect(yield* refused([s, { ...m, note: { en: '', de: 'M' } }, l])).toEqual([
				{ field: 'sizes.m.note.de', ...by }
			]);
			expect(yield* refused([{ ...s, price: 1 }, m, l])).toEqual([{ field: 'sizes.s', ...by }]);
			expect(yield* refused([s, l])).toEqual([
				{ field: 'sizes.m.price', ...by },
				{ field: 'sizes.m.note.de', ...by }
			]);
			expect(yield* refused([m, s, l])).toEqual([{ field: 'sizes', ...by }]);
			const same = yield* send(bo, 1, [s, { ...m, price: 11 }, l]);
			expect(same.reply).toEqual({ record: null, changed: [] });
			expect(sizesOf(yield* readOf(bo, same.commits))).toEqual([
				l,
				{ ...m, price: 11, note: { en: '', de: 'Mittel' } }
			]);
		})
	));

test('a removed part that somebody brought back and changed goes back to the sender', () =>
	run(
		Effect.gen(function* () {
			const { ada, bo } = yield* openProducts();
			yield* ada.client.CreateProduct(shirt);
			yield* send(ada, 1, [s, l]);
			yield* sending([s, l])(bo, 2, [s, m, l]);
			const back = (revision: number) => sending([s, l])(ada, revision, [s, m, l]);
			const { reply } = yield* back(2);
			expect(reply).toEqual({ record: null, changed: [] });
			const { commits } = yield* send(bo, 3, [s, { ...m, price: 12 }, l]);
			expect(yield* Effect.flip(back(2))).toMatchObject({
				_tag: 'ChangedMeanwhile',
				record: { sizes: [s, { ...m, price: 12 }, l] },
				changes: [
					{ field: 'sizes.m', by: 'Bo', revision: 3 },
					{ field: 'sizes.m.price', by: 'Bo', revision: 4 }
				]
			});
			expect(sizesOf(yield* readOf(ada, commits))).toEqual([s, { ...m, price: 12 }, l]);
		})
	));

test('the history says what happened to each part', () =>
	run(
		Effect.gen(function* () {
			const { ada } = yield* openProducts();
			yield* ada.client.CreateMill({ id: 'north', name: 'North mill', secret: false });
			yield* ada.client.CreateProduct(shirt);
			const { commits } = yield* send(ada, 1, [
				l,
				{ ...m, name: 'Medium', price: 11, millId: 'north' },
				size('xl')
			]);
			const { history, labels } = yield* readOf(ada, commits);
			expect(history[0]?.changes).toEqual([
				{ field: 'sizes.m.name', part: 'M', before: 'M', after: 'Medium' },
				{ field: 'sizes.m.price', part: 'M', before: 10, after: 11 },
				{ field: 'sizes.m.millId', part: 'M', before: null, after: 'North mill' },
				{ field: 'sizes.xl', part: 'XL', before: null, after: 'XL' },
				{ field: 'sizes.s', part: 'S', before: 'S', after: null },
				{ field: 'sizes', before: null, after: null }
			]);
			const [mills] = Admin.namesIn(labels.sizes).values();
			expect([...Admin.namesIn(mills)]).toEqual([['north', 'North mill']]);
		})
	));

test('a person from whom the list is hidden reads no part anywhere', () =>
	run(
		Effect.gen(function* () {
			const { ada, gil, pia } = yield* openProducts();
			yield* ada.client.CreateProduct(shirt);
			const { commits: atLeast } = yield* send(ada, 1, [l, { ...m, price: 77 }]);
			const found = yield* readOf(gil, atLeast);
			expect(found.withheld).toEqual(['sizes']);
			expect(JSON.stringify(found)).not.toMatch(/"price"|"XL"|sizes\.|(?<!\d)77(?!\d)/);
			const page = yield* gil.client.ProductPage(
				{ search: '', filters: {}, sort: { by: 'id', descending: false }, take: 5, after: null },
				{ atLeast }
			);
			expect(page.entries.map(({ record }) => record.sizes)).toEqual([undefined]);
			for (const after of [[s, { ...m, price: 78 }, l], [s, m, l, size('m2', 13)], [s, m, l], []])
				expect(yield* Effect.flip(send(gil, 1, after))).toEqual(
					expect.objectContaining({ _tag: 'FieldClosed', field: 'sizes' })
				);
			const stock = { id: 'shirt', sizes: Admin.partsChange([], [size('q')]) };
			expect(yield* Effect.flip(gil.client.StockProduct(stock))).toMatchObject({
				_tag: 'FieldClosed',
				field: 'sizes'
			});
			const renamed = yield* Effect.flip(
				pia.client.UpdateProduct({
					id: 'shirt',
					revision: 1,
					changes: { sizes: Admin.partsChange([m], [{ ...m, price: 76 }]) }
				})
			);
			expect(renamed).toMatchObject({ record: {}, changes: [{ field: 'sizes.m.price' }] });
			expect(JSON.stringify(renamed)).not.toMatch(/77|Ada/);
		})
	));

test('a list that its record closes is refused once, with the name of the field', () =>
	run(
		Effect.gen(function* () {
			const { ada, bo } = yield* openProducts();
			yield* ada.client.CreateProduct(shirt);
			const sealed = { id: 'shirt', revision: 1, changes: { name: 'Sealed' } };
			yield* ada.client.UpdateProduct(sealed);
			expect(yield* Effect.flip(send(bo, 2, [{ ...s, price: 1 }, size('x')]))).toMatchObject({
				_tag: 'FieldClosed',
				field: 'sizes'
			});
		})
	));

test('a check of a part and one of the record name the part, and old values stop nobody', () =>
	run(
		Effect.gen(function* () {
			const { ada, pia } = yield* openProducts();
			yield* ada.client.CreateProduct(shirt);
			const problems = (session: Session, after: readonly Size[]) =>
				Effect.map(Effect.flip(send(session, 1, after)), (failure) =>
					failure._tag === 'RecordUnfit' ? failure.problems : failure
				);
			expect(yield* problems(ada, [s, { ...m, cost: 20 }, { ...l, price: 13 }])).toEqual([
				{ fields: ['sizes.l.price'], text: 'No size costs 13 euros.' },
				{ fields: ['sizes.m.price'], text: 'Ask at least the cost.' }
			]);
			expect(yield* problems(pia, [s, { ...m, cost: 20 }, l])).toEqual([
				{ fields: [], text: null }
			]);
			expect(yield* problems(pia, [s, m, l, { ...size('x', 1), cost: 20 }])).toEqual([
				{ fields: ['sizes.x.price'], text: 'Ask at least the cost.' }
			]);
		})
	));

test('a part refers only to a record that the person may see', () =>
	run(
		Effect.gen(function* () {
			const { ada, bo } = yield* openProducts();
			yield* ada.client.CreateMill({ id: 'north', name: 'North', secret: false });
			yield* ada.client.CreateMill({ id: 'south', name: 'South', secret: true });
			yield* ada.client.CreateProduct({ ...shirt, sizes: [{ ...s, millId: 'south' }, m, l] });
			const held = sending([{ ...s, millId: 'south' }, m, l]);
			const chosen = (after: readonly Size[]) =>
				Effect.map(Effect.flip(held(bo, 1, after)), (failure) =>
					failure._tag === 'ReferenceRefused' ? failure.chosen : failure
				);
			const kept = { ...s, millId: 'south' };
			expect(yield* chosen([kept, { ...m, millId: 'south' }, l])).toEqual([
				{ field: 'sizes.m.millId', id: 'south' }
			]);
			expect(yield* chosen([kept, m, l, { ...size('x'), millId: 'west' }])).toEqual([
				{ field: 'sizes.x.millId', id: 'west' }
			]);
			const { commits } = yield* held(bo, 1, [{ ...kept, price: 5 }, { ...m, millId: 'north' }, l]);
			const { labels, history } = yield* readOf(bo, commits);
			expect(Admin.namesIn(Admin.namesIn(labels.sizes).get('millId'))).toEqual(
				new Map([['north', 'North']])
			);
			expect(JSON.stringify(history)).not.toContain('South');
		})
	));

test('a list takes no more parts than it says, and a stranger does no harm', () =>
	run(
		Effect.gen(function* () {
			const { ada } = yield* openProducts();
			const label = (id: string) => ({ id, text: id });
			yield* ada.client.CreateProduct({ ...shirt, labels: [label('a'), label('b')] });
			const labels = (after: ReadonlyArray<ReturnType<typeof label>>) =>
				ada.client.UpdateProduct({
					id: 'shirt',
					revision: 1,
					changes: { labels: Admin.partsChange([label('a'), label('b')], after) }
				});
			const tooMany = ['a', 'b', 'c', 'd'].map(label);
			expect(yield* Effect.flip(labels(tooMany))).toMatchObject({
				_tag: 'RecordUnfit',
				problems: [{ fields: ['labels'], text: 'This list holds at most 3 entries.' }]
			});
			const nothing = Admin.partsChange<Size>([], []);
			const strange = (sizes: object) =>
				Effect.exit(
					ada.client.UpdateProduct({
						id: 'shirt',
						revision: 1,
						changes: { sizes: { ...nothing, ...sizes } }
					})
				);
			for (const id of ['', '__proto__', 'constructor', 'toString']) {
				const named = JSON.parse(`{ ${JSON.stringify(id)}: { "price": 1 } }`) as object;
				expect(Exit.isFailure(yield* strange({ added: [size(id)] }))).toBe(true);
				expect(Exit.isFailure(yield* strange({ changed: named }))).toBe(true);
			}
			expect(Exit.isFailure(yield* strange({ added: [size('x'), size('x')] }))).toBe(true);
			const many = Array.from({ length: 201 }, (_, index) => size(`q${index}`));
			expect(Exit.isFailure(yield* strange({ added: many }))).toBe(true);
			const { commits } = yield* ada.client.UpdateProduct({
				id: 'shirt',
				revision: 1,
				changes: { name: 'Shirts' }
			});
			expect((yield* readOf(ada, commits)).record).toMatchObject({
				...shirt,
				name: 'Shirts',
				labels: [label('a'), label('b')]
			});
		})
	));

test('a change of a part that nobody knows is refused at that part', () =>
	run(
		Effect.gen(function* () {
			const { ada } = yield* openProducts();
			yield* ada.client.CreateProduct(shirt);
			const ghost = size('ghost');
			const change = Admin.partsChange([ghost], [{ ...ghost, price: 3 }]);
			const asked = { id: 'shirt', revision: 1, changes: { sizes: change } };
			expect(yield* Effect.flip(ada.client.UpdateProduct(asked))).toMatchObject({
				_tag: 'ChangedMeanwhile',
				changes: [{ field: 'sizes.ghost' }]
			});
		})
	));

test('a command of the project changes parts with the same checks', () =>
	run(
		Effect.gen(function* () {
			const { ada } = yield* openProducts();
			yield* ada.client.CreateProduct(shirt);
			const stock = (after: readonly Size[]) =>
				ada.client.StockProduct({ id: 'shirt', sizes: Admin.partsChange(shirt.sizes, after) });
			expect(yield* Effect.flip(stock([{ ...s, price: 1, cost: 2 }, m, l]))).toMatchObject({
				_tag: 'RecordUnfit',
				problems: [{ fields: ['sizes.s.price'], text: 'Ask at least the cost.' }]
			});
			expect(yield* Effect.flip(stock([{ ...s, millId: 'west' }, m, l]))).toMatchObject({
				_tag: 'ReferenceRefused',
				chosen: [{ field: 'sizes.s.millId', id: 'west' }]
			});
			const { commits } = yield* stock([m, { ...s, price: 1 }]);
			expect(sizesOf(yield* readOf(ada, commits))).toEqual([m, { ...s, price: 1 }]);
		})
	));

test('a record comes back with its parts, unless a part names a record that is gone', () =>
	run(
		Effect.gen(function* () {
			const { ada, bo, gil } = yield* openProducts();
			yield* ada.client.CreateMill({ id: 'north', name: 'North', secret: false });
			const sizes = [s, { ...m, millId: 'north' }];
			yield* ada.client.CreateProduct({ ...shirt, sizes });
			yield* ada.client.ArchiveProduct({ id: 'shirt' });
			yield* ada.client.ArchiveMill({ id: 'north' });
			const refused = (session: Session) =>
				Effect.flip(session.client.RestoreProduct({ id: 'shirt' }));
			expect(yield* refused(bo)).toMatchObject({
				_tag: 'ReferenceRefused',
				chosen: [{ field: 'sizes.m.millId', id: 'north' }]
			});
			expect(yield* refused(gil)).toMatchObject({
				_tag: 'ReferenceRefused',
				chosen: [{ field: '', id: '' }]
			});
			yield* ada.client.RestoreMill({ id: 'north' });
			const { commits } = yield* ada.client.RestoreProduct({ id: 'shirt' });
			expect(sizesOf(yield* readOf(ada, commits))).toEqual(sizes);
		})
	));

const depotWith = (fields: Schema.Struct.Fields) => {
	const Part = Schema.Struct({ id: Schema.String, name: Schema.String, ...fields });
	class PartRecord extends Records.Aggregate('Part', {
		schema: Part,
		right: MayBorrow
	}) {}
	class Parts extends Records.Resource('Parts', {
		from: PartRecord,
		right: MayBorrow,
		title: 'name'
	}) {}
	const resources = Records.all(Parts);
	class Depot extends Domain.Model('Depot', resources) {}
	class DepotApi extends Domain.Api('DepotApi', { model: Depot }) {}
	return {
		DepotApi,
		live: resources.guards.pipe(
			Layer.provideMerge(Depot.layer(resources.layer)),
			Layer.provideMerge(guardsLive)
		)
	};
};
const Named = Schema.Struct({ id: Schema.String, name: Schema.String });
const holding = (more: Schema.Struct.Fields) => ({
	sizes: Admin.Parts(Schema.Struct({ ...Named.fields, ...more }) as unknown as typeof Named, {
		title: 'name'
	})
});

const listing = {
	search: '',
	filters: {},
	sort: { by: 'id', descending: false },
	take: 25,
	after: null
} as const;

test('a field that comes to the parts later reads as no value until somebody fills it', () =>
	run(
		Effect.gen(function* () {
			const { store } = yield* postgres.emptyDatabase;
			const stored = Layer.succeedContext(yield* Layer.build(store));
			const host = Layer.succeedContext(yield* Layer.build(Domain.InMemory));
			const old = { id: 'a', name: 'Bolt', sizes: [{ id: 'm', name: 'M' }] };
			const visit = <A, E>(
				fields: Schema.Struct.Fields,
				use: (client: ReturnType<typeof clientOf>) => Effect.Effect<A, E>
			) =>
				Effect.gen(function* () {
					const depot = depotWith(fields);
					const context = yield* Layer.build(depot.live.pipe(Layer.provide([host, stored])));
					const client = yield* depot.DepotApi.clientInProcess.pipe(
						Effect.provide(carry('ada')),
						Effect.provideContext(context)
					);
					return yield* use(client as never);
				}).pipe(Effect.scoped);
			const filled = (client: ReturnType<typeof clientOf>) =>
				client.PartPage(listing).pipe(
					Effect.repeat({
						until: ({ entries }) => entries.length === 1,
						schedule: Schedule.spaced('20 millis')
					})
				);
			yield* visit(holding({}), (client) => Effect.andThen(client.CreatePart(old), filled(client)));
			const later = { weight: Schema.NullOr(Schema.Int), note: Schema.String };
			const found = yield* visit(holding(later), (client) =>
				Effect.gen(function* () {
					const [row] = (yield* filled(client)).entries;
					const changed = { ...nothingChanged, changed: { m: { weight: 4 } } };
					const { commits: atLeast } = yield* client.UpdatePart({
						id: 'a',
						revision: 1,
						changes: { sizes: changed }
					});
					return [row, yield* client.PartDetails({ id: 'a' }, { atLeast })];
				})
			);
			expect(found.map((each) => each?.record)).toMatchObject([
				{ sizes: [{ id: 'm', name: 'M', weight: null, note: '' }] },
				{ sizes: [{ id: 'm', name: 'M', weight: 4, note: '' }] }
			]);
		})
	));

const nothingChanged = Admin.partsChange([], []);
const clientOf = (): {
	readonly CreatePart: (input: object) => Effect.Effect<unknown>;
	readonly UpdatePart: (input: object) => Effect.Effect<{ readonly commits: unknown }>;
	readonly PartPage: (
		input: object
	) => Effect.Effect<{ readonly entries: ReadonlyArray<{ readonly record: object }> }>;
	readonly PartDetails: (
		input: object,
		options: { readonly atLeast: unknown }
	) => Effect.Effect<{ readonly record: object } | null>;
} => {
	throw new Error('Only its type is used');
};

test('a model that cannot keep its parts stops with the name of the field', () => {
	const declare = (fields: Schema.Struct.Fields) => () => depotWith(fields);
	expect(declare(holding({ toString: Schema.String }))).toThrow('The name toString already has');
	expect(declare(holding({ price: Schema.NumberFromString }))).toThrow(
		'The field sizes.price has a schema that changes its value on the way'
	);
	expect(declare(holding({ grade: Schema.Literals([1, 'best']) }))).toThrow(
		'The field sizes.grade holds more than Records.Aggregate can keep'
	);
	const Bolt = Schema.Struct({ id: Schema.String, name: Schema.String, ...holding({}) });
	class BoltCut extends Domain.Event('BoltCut', snapshotOf(Bolt)) {}
	class CutBolt extends Domain.Command('CutBolt', {
		middleware: [SignedIn, MayBorrow],
		input: { id: Schema.String, ...Admin.changesOf(holding({})) },
		events: [BoltCut],
		rejects: [RecordMissing]
	}) {}
	expect(() =>
		Records.Aggregate('Bolt', {
			schema: Bolt,
			right: MayBorrow,
			commands: [CutBolt],
			decide: { CutBolt: () => ({}) }
		})
	).toThrow('CutBolt takes sizes, a list of parts, so it needs the rejection RecordUnfit');
	class BoltRecord extends Records.Aggregate('Bolt', { schema: Bolt, right: MayBorrow }) {}
	for (const given of [{ search: ['sizes'] }, { filters: ['sizes'] }, { sorts: ['sizes'] }])
		expect(() =>
			Records.Resource('Bolts', {
				from: BoltRecord,
				right: MayBorrow,
				title: 'name',
				...(given as { readonly search?: ReadonlyArray<'name'> })
			})
		).toThrow('Bolts searches, filters, sorts or names its records by sizes');
});
