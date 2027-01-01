import * as Domain from '@alchemy.run/domain';
import * as InMemory from '@alchemy.run/domain/InMemory';
import * as Clock from 'effect/Clock';
import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Headers from 'effect/http/Headers';
import * as Layer from 'effect/Layer';
import * as References from 'effect/References';
import * as RpcMiddleware from 'effect/rpc/RpcMiddleware';
import * as Schedule from 'effect/Schedule';
import * as Schema from 'effect/Schema';
import { WorkflowEngine } from 'effect/workflow';
import * as Admin from '#repo/core/internal';
import {
	connect,
	RecordArchived,
	RecordMissing,
	recordsOf,
	RecordStore,
	RecordUnfit,
	snapshotOf
} from '../index.ts';
import { RunPace } from '../run-live.ts';
import { makeTime } from './time.ts';
import { Hosted } from './hosted.ts';

const Someone = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	lacks: Schema.Array(Schema.String)
});
export type Someone = typeof Someone.Type;

class Asker extends Domain.RequestContext<Asker>()('Files/Asker', Someone) {}
class NotAllowed extends Schema.TaggedError<NotAllowed>()('NotAllowed', { right: Schema.String }) {}
class SignedIn extends RpcMiddleware.Service<SignedIn, { provides: Asker }>()('SignedIn', {
	error: NotAllowed,
	requiredForClient: true
}) {}
const needs = { error: NotAllowed };
class MayList extends RpcMiddleware.Service<MayList, { requires: Asker }>()('MayList', needs) {}
class MayOpen extends RpcMiddleware.Service<MayOpen, { requires: Asker }>()('MayOpen', needs) {}
class MayCreate extends RpcMiddleware.Service<MayCreate, { requires: Asker }>()(
	'MayCreate',
	needs
) {}
class MayChange extends RpcMiddleware.Service<MayChange, { requires: Asker }>()(
	'MayChange',
	needs
) {}
class MayImport extends RpcMiddleware.Service<MayImport, { requires: Asker }>()(
	'MayImport',
	needs
) {}

const holds =
	({ lacks }: Someone) =>
	({ key }: Admin.Right) =>
		!lacks.includes(key);

const Records = recordsOf({ session: SignedIn, person: Asker, holds });
const sees = ({ lacks }: Someone) => (lacks.includes('secrets') ? { secret: false } : {});
const secret = Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false)));

const Supplier = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	email: Schema.NullOr(Admin.Email()).pipe(Schema.withDecodingDefaultKey(Effect.succeed(null))),
	secret
});
class SupplierRecord extends Records.Aggregate('Supplier', {
	schema: Supplier,
	right: MayCreate,
	sees,
	access: { email: { hidden: ({ person }) => person.lacks.includes('email') } }
}) {}
class Suppliers extends Records.Resource('Suppliers', {
	from: SupplierRecord,
	right: { list: MayList, record: MayOpen },
	noun: { one: 'supplier', other: 'suppliers' },
	title: 'name'
}) {}

const Product = Schema.Struct({
	id: Schema.String,
	name: Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(40)),
	sku: Schema.String.annotate({ title: 'SKU' }),
	price: Schema.Number.check(Schema.isGreaterThanOrEqualTo(0)),
	supplierId: Schema.NullOr(Schema.String.pipe(Admin.refersTo(() => SupplierRecord.schema))).pipe(
		Schema.withDecodingDefaultKey(Effect.succeed(null))
	),
	label: Schema.String.pipe(Schema.withDecodingDefaultKey(Effect.succeed(''))),
	secret
}).check(
	Schema.makeFilter(
		({ name, price }) =>
			name !== 'Gift' || price === 0 || { path: ['price'], issue: 'A gift is free.' }
	)
);
class ProductRenamed extends Domain.Event('ProductRenamed', snapshotOf(Product)) {}
class RenameProduct extends Domain.Command('RenameProduct', {
	middleware: [SignedIn, MayChange],
	input: { id: Schema.String, name: Schema.String },
	events: [ProductRenamed],
	rejects: [RecordMissing, RecordArchived, RecordUnfit]
}) {}
class ProductRecord extends Records.Aggregate('Product', {
	schema: Product,
	right: MayCreate,
	deletes: MayCreate,
	sees,
	access: {
		label: { hidden: ({ person }) => person.lacks.includes('label') },
		sku: { hidden: ({ person }) => person.lacks.includes('sku') }
	},
	commands: [RenameProduct],
	decide: { RenameProduct: (_, { name }) => ({ name }) }
}) {}
const Rename = Admin.Action('RenameProduct', {
	command: RenameProduct,
	right: MayChange,
	on: ProductRecord.schema,
	title: 'Rename',
	given: { id: 'id' }
});
class Products extends Records.Resource('Products', {
	from: ProductRecord,
	right: { list: MayList, record: MayOpen },
	noun: { one: 'product', other: 'products' },
	title: 'name',
	sorts: ['id', 'name'],
	update: Rename,
	onMany: ['Archive'],
	imports: { right: MayImport, by: 'sku' }
}) {}
export const importCommand = Products.imports?.command;

const Note = Schema.Struct({ id: Schema.String, text: Schema.String });
class NoteRecord extends Records.Aggregate('Note', { schema: Note, right: MayCreate }) {}
class Notes extends Records.Resource('Notes', {
	from: NoteRecord,
	right: MayList,
	title: 'text',
	imports: MayImport
}) {}

const Size = Schema.Struct({ id: Schema.String, name: Schema.String, price: Schema.Int });
const readable = Schema.makeFilter((name: string) => {
	if (name === 'Broken') throw new Error('This check has a mistake');
	return true;
});
const GiftSet = Schema.Struct({
	id: Schema.String,
	name: Schema.String.check(readable),
	title: Admin.Languages({ en: 'English', de: 'German' }).text(Schema.String),
	sizes: Admin.Parts(Size, { title: 'name', most: 5 }),
	supplierIds: Schema.Array(Schema.String.pipe(Admin.refersTo(() => SupplierRecord.schema))).pipe(
		Schema.withDecodingDefaultKey(Effect.succeed([]))
	)
}).check(
	Schema.makeFilter(
		({ name }) => name !== 'Lost' || { path: ['nowhere'], issue: 'This field does not exist.' }
	)
);
class GiftSetRecord extends Records.Aggregate('GiftSet', { schema: GiftSet, right: MayCreate }) {}
class GiftSets extends Records.Resource('GiftSets', {
	from: GiftSetRecord,
	right: MayList,
	title: 'name',
	imports: MayImport
}) {}

const resources = Records.all(Suppliers, Products, Notes, GiftSets);
const Greeting = Domain.Policy('Greeting', {
	from: ProductRecord,
	on: [ProductRecord.Created]
});
class Files extends Domain.Model('Files', {
	...resources,
	policies: [...resources.policies, Greeting]
}) {}
class FilesApi extends Domain.Api('FilesApi', { model: Files }) {}
const connected = connect(FilesApi);

const patience = '150 seconds';

const Mistaken = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	price: Schema.Number,
	reason: Schema.String.annotate({ title: 'Reason' })
});
export const startServerWith = (mistake: 'price' | 'secret' | 'title' | 'action' | 'none') => {
	const fields = {
		...Mistaken.fields,
		...(mistake === 'secret' && {
			price: Admin.Secret(Schema.String) as unknown as typeof Schema.Number
		}),
		...(mistake === 'title' && {
			reason: Schema.String.annotate({ title: 'Why this row stayed out' })
		})
	};
	class SaleRecord extends Records.Aggregate('Sale', {
		schema: Schema.Struct(fields),
		right: MayCreate
	}) {}
	const Import = Admin.Action('Import', {
		command: SaleRecord.Archive,
		right: MayCreate,
		on: SaleRecord.schema,
		title: 'Import',
		given: { id: 'id' }
	});
	class Sales extends Records.Resource('Sales', {
		from: SaleRecord,
		right: MayList,
		title: 'name',
		actions: mistake === 'action' ? [Import] : [],
		imports: {
			right: MayImport,
			by: mistake === 'price' || mistake === 'secret' ? 'price' : 'name'
		}
	}) {}
	const sales = Records.all(Sales);
	return Layer.build(
		(
			Domain.Model('Sales', { ...sales }).layer(sales.layer) as Layer.Layer<
				never,
				never,
				RecordStore
			>
		).pipe(
			Layer.provide(WorkflowEngine.layerMemory),
			Layer.provide(InMemory.make().layer),
			Layer.provide(RecordStore.layerMemory),
			Layer.provide(Layer.succeed(Records.People, { now: () => Effect.succeed(null) }))
		)
	);
};

const allow = (right: Admin.Right) =>
	Effect.fn(function* <A, E, R>(effect: Effect.Effect<A, E, R>) {
		const asker = yield* Asker;
		return yield* holds(asker)(right) ? effect : new NotAllowed({ right: right.key });
	});

export type Row = Admin.ImportRow;
export const rowOf = (line: number, values: Row['values'], more: Partial<Row> = {}): Row => ({
	line,
	id: `f1-${line}`,
	revision: null,
	met: [],
	values,
	cells: Object.values(values).map(String),
	reason: null,
	...more
});
export const askedOf = (
	line: number,
	values: Row['values'],
	more: Partial<Admin.ImportAsked> = {}
): Admin.ImportAsked => ({
	line,
	id: null,
	own: `f1-${line}`,
	values,
	names: {},
	unread: [],
	...more
});

export const openFiles = Effect.fn(function* ({
	store = RecordStore.layerMemory,
	host,
	pace = {},
	clock
}: {
	readonly store?: Layer.Layer<RecordStore, unknown>;
	readonly host?: ReturnType<typeof InMemory.make>['layer'];
	readonly pace?: Partial<typeof RunPace.Service>;
	readonly clock?: Clock.Clock;
} = {}) {
	const time = yield* makeTime;
	const people = new Map(
		['ada', 'bo'].map((id): [string, Someone] => [
			id,
			{ id, name: `${id[0]?.toUpperCase()}${id.slice(1)}`, lacks: [] }
		])
	);
	const lacking = (id: string, ...lacks: readonly string[]) =>
		void people.set(id, { id, name: id, lacks });
	const directory = { isAway: false };
	const greeted: Array<{ id: string; isImport: boolean }> = [];
	const greeting = Greeting.toLayer(
		Effect.succeed(({ event, envelope }) =>
			Effect.sync(
				() => void greeted.push({ id: event.record.id, isImport: Records.isImport(envelope) })
			)
		)
	);
	const guards = Layer.mergeAll(
		Layer.succeed(SignedIn, (effect, { headers }) => {
			const asker = people.get(headers['person'] ?? '');
			return asker && holds(asker)(SignedIn)
				? Effect.provideService(effect, Asker, asker)
				: Effect.fail(new NotAllowed({ right: SignedIn.key }));
		}),
		Layer.succeed(MayList, allow(MayList)),
		Layer.succeed(MayOpen, allow(MayOpen)),
		Layer.succeed(MayCreate, allow(MayCreate)),
		Layer.succeed(MayChange, allow(MayChange)),
		Layer.succeed(MayImport, allow(MayImport)),
		Layer.succeed(Records.People, {
			now: (id) =>
				Effect.suspend(() =>
					directory.isAway ? Effect.fail('away') : Effect.succeed(people.get(id) ?? null)
				)
		}),
		Layer.effect(
			RunPace,
			Effect.map(RunPace, (usual) => ({ ...usual, ...pace }))
		),
		Layer.succeed(Clock.Clock, clock ?? time.clock)
	);
	const context = yield* Layer.build(
		resources.guards.pipe(
			Layer.provideMerge(Files.layer(Layer.mergeAll(resources.layer, greeting))),
			Layer.provide(host ? Layer.empty : WorkflowEngine.layerMemory),
			Layer.provide(host ?? InMemory.make({ now: time.now }).layer),
			Layer.provideMerge(store),
			Layer.provideMerge(guards)
		)
	).pipe(
		Effect.provideService(Hosted, Files),
		Effect.provideService(References.MinimumLogLevel, 'Warn')
	);
	const here = <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.provide(effect, context);
	const carry = (id: string) =>
		RpcMiddleware.layerClient(SignedIn, ({ request, next }) =>
			next({ ...request, headers: Headers.set(request.headers, 'person', id) })
		);
	const as = (id: string) => here(Effect.provide(FilesApi.clientInProcess, carry(id)));
	const panelOf = (id: string) =>
		here(
			Layer.build(
				connected
					.sources(Products)
					.pipe(Layer.provide(FilesApi.layerClientInProcess), Layer.provide(carry(id)))
			)
		).pipe(Effect.map((sources) => Context.get(sources, Admin.PanelSource)));
	const ada = yield* as('ada');
	type Client = typeof ada;
	const ended = (id: string, client: Client = ada) =>
		client.PilasterRunAnswer({ id }).pipe(
			Effect.repeat({
				until: ({ stands }) => stands._tag === 'Ended',
				schedule: Schedule.spaced('20 millis')
			}),
			Effect.timeout(patience)
		);
	const start = (
		id: string,
		parts: number,
		more: { readonly existing?: 'leaveOut' | 'change'; readonly client?: Client } = {}
	) =>
		(more.client ?? ada).ProductImport({
			id,
			file: 'products.csv',
			columns: ['Name', 'SKU', 'Price'],
			rows: parts,
			parts,
			existing: more.existing ?? 'leaveOut'
		});
	const bring = Effect.fn(function* (
		id: string,
		parts: ReadonlyArray<readonly Row[]>,
		more: Parameters<typeof start>[2] = {}
	) {
		const client = more.client ?? ada;
		yield* start(id, parts.length, more);
		yield* Effect.forEach(parts, (rows, part) => client.PilasterImportRows({ id, part, rows }));
		return yield* ended(id, client);
	});
	const listed = Effect.fn(function* (client: Client = ada) {
		const { entries } = yield* client.ProductPage({
			search: '',
			filters: {},
			sort: { by: 'id', descending: false },
			take: 100,
			after: null
		});
		return entries.map(({ record }) => record);
	});
	const counted = Effect.orDie(ada.ProductCount({ search: '', filters: {} }));
	const settled = <A>(wanted: Effect.Effect<A>, isThere: (found: A) => boolean) =>
		wanted.pipe(
			Effect.repeat({ until: isThere, schedule: Schedule.spaced('20 millis') }),
			Effect.timeout(patience)
		);
	const rows = yield* here(Effect.map(RecordStore, ({ runs }) => runs));
	return {
		time,
		people,
		lacking,
		directory,
		greeted,
		here,
		as,
		ada,
		panelOf,
		start,
		bring,
		ended,
		listed,
		counted,
		settled,
		rows
	};
});
