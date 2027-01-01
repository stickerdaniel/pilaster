import * as Domain from '@alchemy.run/domain';
import * as InMemory from '@alchemy.run/domain/InMemory';
import * as Effect from 'effect/Effect';
import * as Headers from 'effect/http/Headers';
import * as Layer from 'effect/Layer';
import * as References from 'effect/References';
import * as RpcMiddleware from 'effect/rpc/RpcMiddleware';
import * as Schema from 'effect/Schema';
import { WorkflowEngine } from 'effect/workflow';
import * as Admin from '#repo/core/internal';
import { recordsOf, RecordStore } from '../index.ts';
import { PANEL, PilasterTeam, PilasterTeamArranged, type ViewToForget } from '../team.ts';
import { Hosted } from './hosted.ts';

const RIGHTS = ['MaySell', 'MayList', 'MayOpen', 'MayCurate', 'MaySeeDrafts'] as const;
type RightName = (typeof RIGHTS)[number];

const Someone = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	hidden: Schema.Array(Schema.String),
	lacks: Schema.Array(Schema.Literals(RIGHTS))
});
export type Someone = typeof Someone.Type;

const person = (
	id: string,
	name: string,
	{ hidden = [], lacks = [] }: Partial<Pick<Someone, 'hidden' | 'lacks'>> = {}
): Someone => ({ id, name, hidden, lacks });

const PEOPLE = [
	person('u-ada-71', 'Ada Lovelace', { lacks: ['MayCurate'] }),
	person('u-ben-72', 'Ben Bitdiddle', { hidden: ['cost'], lacks: ['MaySell'] }),
	person('u-cem-73', 'Cem Aydin', { hidden: ['cost'] }),
	person('u-bo-74', 'Bo Diddley', { lacks: ['MayList'] }),
	person('u-dee-75', 'Dee Dee')
] as const;

class Asker extends Domain.RequestContext<Asker>()('Bazaar/Asker', Someone) {}
class NotAllowed extends Schema.TaggedError<NotAllowed>()('NotAllowed', {}) {}
class SignedIn extends RpcMiddleware.Service<SignedIn, { provides: Asker }>()('Bazaar/SignedIn', {
	error: NotAllowed,
	requiredForClient: true
}) {}
const guard = { error: NotAllowed };
class MaySell extends RpcMiddleware.Service<MaySell, { requires: Asker }>()(
	'Bazaar/MaySell',
	guard
) {}
class MayList extends RpcMiddleware.Service<MayList, { requires: Asker }>()(
	'Bazaar/MayList',
	guard
) {}
class MayOpen extends RpcMiddleware.Service<MayOpen, { requires: Asker }>()(
	'Bazaar/MayOpen',
	guard
) {}
class MayCurate extends RpcMiddleware.Service<MayCurate, { requires: Asker }>()(
	'Bazaar/MayCurate',
	guard
) {}
class MaySeeDrafts extends RpcMiddleware.Service<MaySeeDrafts, { requires: Asker }>()(
	'Bazaar/MaySeeDrafts',
	guard
) {}

const holds =
	({ lacks }: Someone) =>
	({ key }: Admin.Right) =>
		!lacks.some((right: RightName) => key === `Bazaar/${right}`);

const Records = recordsOf({ session: SignedIn, person: Asker, holds });

export const BREAKS = 'breaks';
export const LENS_BREAKS = 'lens breaks';
const hiddenAs = (field: string) => ({
	hidden: ({ person }: { readonly person: Someone }) => {
		if (person.hidden.includes(BREAKS)) throw new Error('The rule itself is broken');
		return person.hidden.includes(field);
	}
});

const Supplier = Schema.Struct({ id: Schema.String, name: Schema.String });
class SupplierRecord extends Records.Aggregate('Supplier', {
	schema: Supplier,
	right: MaySell
}) {}
const Product = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	serial: Schema.String,
	cost: Schema.Number,
	state: Admin.Choice({ draft: 'Draft', onSale: 'On sale' }),
	supplierId: Schema.NullOr(Schema.String.pipe(Admin.refersTo(() => SupplierRecord.schema)))
});
class ProductRecord extends Records.Aggregate('Product', {
	schema: Product,
	right: MaySell,
	access: {
		name: hiddenAs('name'),
		cost: hiddenAs('cost'),
		serial: {
			hidden: ({ person, values }) => person.hidden.includes('serial') && values.state === 'draft'
		}
	}
}) {}

class Drafts extends Records.Lens('Drafts', {
	from: ProductRecord,
	right: MaySeeDrafts,
	where: ({ person }) => {
		if (person.hidden.includes(LENS_BREAKS)) throw new Error('The lens itself is broken');
		return { state: 'draft' };
	},
	filters: ['serial']
}) {}
class Offer extends Records.Filter('Offer', {
	from: ProductRecord,
	title: 'Good for',
	choices: {
		gift: { title: 'A gift', where: () => ({ state: 'onSale', cost: { lt: 4711 } }) },
		stock: { title: 'The stock', where: () => ({ state: 'draft' }) }
	}
}) {}
const products = {
	from: ProductRecord,
	right: { list: MayList, record: MayOpen },
	title: 'id',
	search: ['name'],
	filters: ['cost', 'state', 'serial', Offer],
	sorts: ['id', 'cost', 'name']
} as const;
class Products extends Records.Resource('Products', { ...products, lenses: [Drafts] }) {}
class Suppliers extends Records.Resource('Suppliers', {
	from: SupplierRecord,
	right: SignedIn,
	title: 'name',
	sharesViews: MayCurate
}) {}

const Note = Schema.Struct({ id: Schema.String, text: Schema.String });
const alone = <const Name extends string>(name: Name) =>
	Records.Aggregate(name, { schema: Note, right: MaySell });
class Secret extends alone('Secret') {}
class Secrets extends Records.Resource('Secrets', {
	from: Secret,
	right: SignedIn,
	title: 'text',
	sharesViews: false
}) {}
class Noted extends Domain.Event('Noted', {
	note: Note,
	by: Schema.Struct({ id: Schema.String, name: Schema.String })
}) {}
class SetNote extends Domain.Command('SetNote', {
	middleware: [SignedIn, MaySell],
	input: { id: Schema.String, text: Schema.String },
	events: [Noted]
}) {}
class NoteLog extends Domain.Aggregate('Note', {
	id: Schema.String,
	state: Schema.NullOr(Note),
	initial: null,
	commands: [SetNote],
	keyOf: ({ id }) => id,
	decide: {
		SetNote: Effect.fn(function* (_, { id, text }) {
			const { id: by, name } = yield* Asker;
			return [new Noted({ note: { id, text }, by: { id: by, name } })];
		})
	},
	evolve: { Noted: (_, { note }) => note }
}) {}
class Notes extends Records.Resource('Notes', {
	from: Records.ByHand({ schema: Note, aggregate: NoteLog, record: ({ note }) => note }),
	right: SignedIn,
	title: 'text',
	update: Admin.Action('SetNote', {
		command: SetNote,
		right: MaySell,
		on: Note,
		title: 'Edit',
		given: { id: 'id' }
	})
}) {}

const resources = Records.all(Products, Suppliers, Secrets, Notes);
class Bazaar extends Domain.Model('Bazaar', resources) {}
class BazaarApi extends Domain.Api('BazaarApi', { model: Bazaar }) {}

const allow = (right: Admin.Right) =>
	Effect.fn(function* <A, E, R>(effect: Effect.Effect<A, E, R>) {
		return yield* holds(yield* Asker)(right) ? effect : new NotAllowed();
	});

export const openBazaar = Effect.fn(function* ({
	store = RecordStore.layerMemory,
	host
}: {
	readonly store?: Layer.Layer<RecordStore, unknown>;
	readonly host?: ReturnType<typeof InMemory.make>['layer'];
} = {}) {
	const people = new Map<string, Someone>(PEOPLE.map((one) => [one.id, one]));
	const guards = Layer.mergeAll(
		Layer.succeed(SignedIn, (effect, { headers }) => {
			const asker = people.get(headers['person'] ?? '');
			return asker ? Effect.provideService(effect, Asker, asker) : new NotAllowed();
		}),
		Layer.succeed(MaySell, allow(MaySell)),
		Layer.succeed(MayList, allow(MayList)),
		Layer.succeed(MayOpen, allow(MayOpen)),
		Layer.succeed(MayCurate, allow(MayCurate)),
		Layer.succeed(MaySeeDrafts, allow(MaySeeDrafts))
	);
	const context = yield* Layer.build(
		resources.guards.pipe(
			Layer.provideMerge(Bazaar.layer(resources.layer)),
			Layer.provide(host ? Layer.empty : WorkflowEngine.layerMemory),
			Layer.provide(host ?? InMemory.make().layer),
			Layer.provideMerge(Layer.merge(store, guards))
		)
	).pipe(
		Effect.provideService(Hosted, Bazaar),
		Effect.provideService(References.MinimumLogLevel, 'Warn')
	);
	const here = <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.provide(effect, context);
	const as = (id: string) =>
		here(
			Effect.provide(
				BazaarApi.clientInProcess,
				RpcMiddleware.layerClient(SignedIn, ({ request, next }) =>
					next({ ...request, headers: Headers.set(request.headers, 'person', id) })
				)
			)
		);
	const [ada, ben, cem, bo, dee] = yield* Effect.all([
		as('u-ada-71'),
		as('u-ben-72'),
		as('u-cem-73'),
		as('u-bo-74'),
		as('u-dee-75')
	]);
	return {
		ada,
		ben,
		cem,
		bo,
		dee,
		people,
		team: here(Effect.flatMap(PilasterTeam, (teams) => teams.get(PANEL))),
		forget: (id: string) => here(Records.Desk.forget(id)),
		forgetViews: (isForgotten: (view: ViewToForget) => boolean) =>
			here(Records.Team.forget(isForgotten)),
		keptBefore: (views: readonly Admin.SavedView[]) =>
			here(
				Effect.flatMap(PilasterTeam, (teams) =>
					teams.import(
						PANEL,
						[
							new PilasterTeamArranged({
								id: PANEL,
								changes: views.map((view) => ({
									_tag: 'Kept',
									view,
									by: { id: 'u-eve-76', name: 'Eve Online' }
								}))
							})
						],
						{ commandId: 'an earlier release' }
					)
				)
			)
	};
});
