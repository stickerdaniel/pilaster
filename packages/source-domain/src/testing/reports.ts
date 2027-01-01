import * as Domain from '@alchemy.run/domain';
import { toToolkit } from '@alchemy.run/domain/Ai';
import * as InMemory from '@alchemy.run/domain/InMemory';
import * as Clock from 'effect/Clock';
import * as Effect from 'effect/Effect';
import * as Headers from 'effect/http/Headers';
import * as Layer from 'effect/Layer';
import * as Logger from 'effect/Logger';
import * as Redacted from 'effect/Redacted';
import * as References from 'effect/References';
import * as RpcMiddleware from 'effect/rpc/RpcMiddleware';
import * as Schedule from 'effect/Schedule';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import { WorkflowEngine } from 'effect/workflow';
import type * as Admin from '#repo/core/internal';
import { FileWriter, StorageAway, StorageRefused } from '../files/index.ts';
import {
	recordsOf,
	RecordStore,
	type MadeFile,
	type Running as RunningFor,
	type SeenRow
} from '../index.ts';
import { RunPace } from '../run-live.ts';
import { writingTo } from './log.ts';
import { makeTime } from './time.ts';
import { Hosted } from './hosted.ts';

const Someone = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	role: Schema.Literals(['seller', 'clerk']),
	lacks: Schema.Array(Schema.String)
});
export type Someone = typeof Someone.Type;

class Asker extends Domain.RequestContext<Asker>()('Reports/Asker', Someone) {}
class NotAllowed extends Schema.TaggedError<NotAllowed>()('NotAllowed', { right: Schema.String }) {}
class SignedIn extends RpcMiddleware.Service<SignedIn, { provides: Asker }>()('SignedIn', {
	error: NotAllowed,
	requiredForClient: true
}) {}
const needs = { error: NotAllowed };
export class MayList extends RpcMiddleware.Service<MayList, { requires: Asker }>()(
	'MayList',
	needs
) {}
class MayOpen extends RpcMiddleware.Service<MayOpen, { requires: Asker }>()('MayOpen', needs) {}
class MayWrite extends RpcMiddleware.Service<MayWrite, { requires: Asker }>()('MayWrite', needs) {}
export class MayReport extends RpcMiddleware.Service<MayReport, { requires: Asker }>()(
	'MayReport',
	needs
) {}

const holds =
	({ lacks }: Someone) =>
	({ key }: Admin.Right) =>
		!lacks.includes(key);

export const Records = recordsOf({ session: SignedIn, person: Asker, holds });

const Product = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	stock: Schema.Int,
	cost: Schema.Int,
	secret: Schema.Boolean
});
class ProductRecord extends Records.Aggregate('Product', {
	schema: Product,
	right: MayWrite,
	deletes: MayWrite,
	sees: ({ role }) => (role === 'seller' ? {} : { secret: false }),
	access: {
		cost: { hidden: ({ person }) => person.role !== 'seller' },
		stock: { readOnly: ({ person }) => person.role !== 'seller' }
	}
}) {}
const Supplier = Schema.Struct({ id: Schema.String, name: Schema.String });
class SupplierRecord extends Records.Aggregate('Supplier', {
	schema: Supplier,
	right: MayWrite
}) {}

const StockFile = Records.Work('StockFile', {
	right: MayReport,
	input: { of: Schema.String },
	gives: 'file'
});
const StockText = Records.Work('StockText', {
	right: MayReport,
	title: 'Count the stock',
	input: { of: Schema.String }
});

const limitOf = ({ lacks }: Someone) => {
	if (lacks.includes('limit')) throw new Error('This person has no limit');
	return 100;
};
class Low extends Records.Lens('Low', {
	from: ProductRecord,
	where: () => ({ stock: { lt: 5 } }),
	waits: true
}) {}
class Costly extends Records.Lens('Costly', {
	from: ProductRecord,
	where: ({ person }) => ({ cost: { gt: limitOf(person) } }),
	waits: true
}) {}

const PRODUCTS = {
	from: ProductRecord,
	right: { list: MayList, record: MayOpen },
	title: 'name',
	filters: ['cost', 'stock', 'name'],
	onMany: ['Archive'],
	lenses: [Low, Costly],
	waits: { stock: 0 }
} as const;
export class Products extends Records.Resource('Products', {
	...PRODUCTS,
	actions: [StockFile, StockText]
}) {}
class ProductsAlone extends Records.Resource('Products', PRODUCTS) {}
export class Suppliers extends Records.Resource('Suppliers', {
	from: SupplierRecord,
	right: MayList,
	title: 'name',
	waits: { name: 'Mill' }
}) {}

const resources = Records.all(Products, Suppliers);
class Reports extends Domain.Model('Reports', resources) {}
const withoutWorks = Records.all(ProductsAlone, Suppliers);
class ReportsWithoutWorks extends Domain.Model('Reports', withoutWorks) {}
const withoutSuppliers = Records.all(Products);
class ReportsWithoutSuppliers extends Domain.Model('Reports', withoutSuppliers) {}
export class ReportsApi extends Domain.Api('ReportsApi', { model: Reports }) {}
class ReportsWithoutWorksApi extends Domain.Api('ReportsApi', { model: ReportsWithoutWorks }) {}
class ReportsWithoutSuppliersApi extends Domain.Api('ReportsApi', {
	model: ReportsWithoutSuppliers
}) {}

const RELEASES = {
	whole: {
		model: Layer.provideMerge(resources.guards, Reports.layer(resources.layer)),
		api: ReportsApi
	},
	withoutWorks: {
		model: Layer.provideMerge(
			withoutWorks.guards,
			ReportsWithoutWorks.layer(withoutWorks.layer)
		) as unknown as never,
		api: ReportsWithoutWorksApi as unknown as typeof ReportsApi
	},
	withoutSuppliers: {
		model: Layer.provideMerge(
			withoutSuppliers.guards,
			ReportsWithoutSuppliers.layer(withoutSuppliers.layer)
		) as unknown as never,
		api: ReportsWithoutSuppliersApi as unknown as typeof ReportsApi
	}
};
export type Release = keyof typeof RELEASES;

export type Running = RunningFor<Someone>;
export type SeenProduct = SeenRow<typeof Products>;
interface Asked {
	readonly of: string;
}
export interface Does {
	text: (asked: Asked, run: Running) => Effect.Effect<string, unknown>;
	file: (asked: Asked, run: Running) => Effect.Effect<MadeFile, unknown>;
}

export const csvOf = (content: MadeFile['content'], name = 'stock.csv'): MadeFile => ({
	name,
	type: 'text/csv',
	content
});

export const lineOf = ({ id, name, stock, cost }: SeenProduct) =>
	`${id},${name},${stock},${cost ?? 'closed'}\n`;

const USUAL: Does = {
	text: (_, run) =>
		Stream.runFold(
			run.rows(Products),
			() => '',
			(text, row) => text + lineOf(row)
		),
	file: (_, run) =>
		Effect.succeed(csvOf(run.rows(Products).pipe(Stream.map(lineOf), Stream.encodeText)))
};

const allow = (right: Admin.Right) =>
	Effect.fn(function* <A, E, R>(effect: Effect.Effect<A, E, R>) {
		const asker = yield* Asker;
		return yield* holds(asker)(right) ? effect : new NotAllowed({ right: right.key });
	});

export const makeStorage = () => {
	const files = new Map<string, { readonly type: string; readonly text: string }>();
	const state: {
		fails: 'away' | 'refused' | null;
		uploading: (key: string) => Effect.Effect<void>;
		removing: (key: string) => Effect.Effect<void>;
		readonly uploads: string[];
		readonly removals: string[];
	} = {
		fails: null,
		uploading: () => Effect.void,
		removing: () => Effect.void,
		uploads: [],
		removals: []
	};
	const asked = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
		Effect.suspend((): Effect.Effect<A, E | StorageAway | StorageRefused, R> => {
			if (state.fails === 'away') return Effect.fail(new StorageAway({ reason: 'no answer' }));
			return state.fails === 'refused'
				? Effect.fail(new StorageRefused({ reason: '403 AccessDenied' }))
				: effect;
		});
	const writer: FileWriter['Service'] = {
		write: ({ key, type, content }) => {
			state.uploads.push(key);
			return asked(
				Effect.gen(function* () {
					const text = yield* Stream.mkString(Stream.decodeText(content));
					yield* state.uploading(key);
					files.set(key, { type, text });
					return new TextEncoder().encode(text).length;
				})
			);
		},
		open: ({ key, name, saves }) =>
			asked(
				Effect.sync(() =>
					Redacted.make(`https://files.test/${key}?name=${name}${saves ? '&saves' : ''}`)
				)
			),
		remove: (key) => {
			state.removals.push(key);
			return asked(Effect.map(state.removing(key), () => void files.delete(key)));
		}
	};
	const texts = () => [...files.values()].map(({ text }) => text);
	return { files, state, texts, layer: Layer.succeed(FileWriter, writer) };
};

const TOOLS = ['StockText', 'StockFile', 'PilasterRunAnswer', 'PilasterResult'] as const;

export const openReports = Effect.fn(function* ({
	store = RecordStore.layerMemory,
	host,
	pace = {},
	clock,
	does = {},
	release = 'whole',
	storage = makeStorage()
}: {
	readonly store?: Layer.Layer<RecordStore, unknown>;
	readonly host?: ReturnType<typeof InMemory.make>['layer'];
	readonly pace?: Partial<typeof RunPace.Service>;
	readonly clock?: Clock.Clock;
	readonly does?: Partial<Does>;
	readonly release?: Release;
	readonly storage?: Pick<ReturnType<typeof makeStorage>, 'layer'>;
} = {}) {
	const time = yield* makeTime;
	const doing: Does = { ...USUAL, ...does };
	const people = new Map(
		(['ada', 'bo', 'cy'] as const).map((id): [string, Someone] => [
			id,
			{ id, name: id, role: id === 'cy' ? 'clerk' : 'seller', lacks: [] }
		])
	);
	const change = (id: string, to: Partial<Someone>) => {
		const person = people.get(id);
		if (person) people.set(id, { ...person, ...to });
	};
	const directory = { isAway: false };
	const heard: string[] = [];
	const guards = Layer.mergeAll(
		Layer.succeed(SignedIn, (effect, { headers }) => {
			const asker = people.get(headers['person'] ?? '');
			return asker && holds(asker)(SignedIn)
				? Effect.provideService(effect, Asker, asker)
				: Effect.fail(new NotAllowed({ right: SignedIn.key }));
		}),
		Layer.succeed(MayList, allow(MayList)),
		Layer.succeed(MayOpen, allow(MayOpen)),
		Layer.succeed(MayWrite, allow(MayWrite)),
		Layer.succeed(MayReport, allow(MayReport)),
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
	const works = Layer.merge(
		StockText.toLayer(Effect.succeed((asked, run) => doing.text(asked, run))),
		StockFile.toLayer(Effect.succeed((asked, run) => doing.file(asked, run)))
	);
	const { model, api } = RELEASES[release];
	const context = yield* Layer.build(
		model.pipe(
			Layer.provide(host ? Layer.empty : WorkflowEngine.layerMemory),
			Layer.provide(host ?? InMemory.make({ now: time.now }).layer),
			Layer.provide(works),
			Layer.provideMerge(store),
			Layer.provideMerge(guards),
			Layer.provide(storage.layer),
			Layer.provide(Logger.layer([writingTo(heard)]))
		)
	).pipe(
		Effect.provideService(Hosted, api.model),
		Effect.provideService(References.MinimumLogLevel, 'Warn')
	);
	const here = <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.provide(effect, context);
	const carry = (id: string) =>
		RpcMiddleware.layerClient(SignedIn, ({ request, next }) =>
			next({ ...request, headers: Headers.set(request.headers, 'person', id) })
		);
	const as = (id: string) => here(Effect.provide(api.clientInProcess, carry(id)));
	const ada = yield* as('ada');
	type Client = typeof ada;
	const settled = <A, E, R>(
		wanted: Effect.Effect<A, E, R>,
		isThere: (found: A) => boolean,
		patience: `${number} seconds` = '60 seconds'
	) =>
		wanted.pipe(
			Effect.repeat({ until: isThere, schedule: Schedule.spaced('20 millis') }),
			Effect.timeout(patience)
		);
	const ended = (id: string, client: Client = ada, patience?: `${number} seconds`) =>
		Effect.map(
			settled(client.PilasterRunAnswer({ id }), ({ stands }) => stands._tag === 'Ended', patience),
			({ stands }) => (stands._tag === 'Ended' ? { how: stands.how, reason: stands.reason } : null)
		);
	const stock = Effect.fn(function* (
		products: ReadonlyArray<Partial<typeof ProductRecord.schema.Type> & { readonly id: string }>
	) {
		const records = yield* here(ProductRecord);
		const created = yield* Effect.forEach(
			products,
			(product) => {
				const record = {
					name: `Product ${product.id}`,
					stock: 1,
					cost: 7,
					secret: false,
					...product,
					revision: 1,
					archived: false
				};
				const event = new ProductRecord.Created({ record, by: { id: 'ada', name: 'ada' } });
				return records.import(product.id, [event], { commandId: 'stock' });
			},
			{ concurrency: 50 }
		);
		yield* here(Effect.forEach(created, (receipt) => Products.projection.caughtUp(receipt)));
	});
	const remove = (id: string) =>
		Effect.andThen(ada.ArchiveProduct({ id }), ada.DeleteProduct({ id }));
	const deletionOf = (id: string) =>
		Effect.map(ada.ProductDetails({ id }), (found) => found?.deletion?.state);
	const isErased = (id: string) => settled(deletionOf(id), (state) => state === 'finished');
	const tool = (id: string, name: (typeof TOOLS)[number], input: object) => {
		const { toolkit, layer } = toToolkit(ReportsApi, {
			expose: TOOLS,
			headers: Effect.succeed({ person: id })
		});
		const call = name.startsWith('Pilaster') ? 'ask' : 'send';
		return Effect.gen(function* () {
			const { handle } = yield* toolkit;
			const answers = yield* handle(`ReportsApi_${name}_${call}`, { input } as never);
			const [last] = yield* Stream.runCollect(answers);
			return last;
		}).pipe(Effect.provide(layer), here);
	};
	const rows = yield* here(Effect.map(RecordStore, ({ runs }) => runs));
	return {
		time,
		doing,
		people,
		change,
		directory,
		heard,
		here,
		as,
		ada,
		ended,
		settled,
		stock,
		remove,
		deletionOf,
		isErased,
		tool,
		rows
	};
});
export type OpenReports = Effect.Success<ReturnType<typeof openReports>>;
