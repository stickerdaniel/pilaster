import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Headers from 'effect/http/Headers';
import * as Layer from 'effect/Layer';
import * as RpcMiddleware from 'effect/rpc/RpcMiddleware';
import * as Schema from 'effect/Schema';
import * as Admin from '#repo/core/internal';
import { recordsOf, RecordStore } from '../index.ts';

const RIGHTS = ['session', 'list', 'record', 'export', 'change'] as const;
export type Held = (typeof RIGHTS)[number];

const Someone = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	rights: Schema.Array(Schema.String)
});
type Someone = typeof Someone.Type;

export const held = new Map<string, readonly Held[]>();

class Asker extends Domain.RequestContext<Asker>()('Boats/Asker', Someone) {}
class NotAllowed extends Schema.TaggedError<NotAllowed>()('NotAllowed', {
	right: Schema.String
}) {}
const refused = { error: NotAllowed };
class SignedIn extends RpcMiddleware.Service<SignedIn, { provides: Asker }>()('Boats/session', {
	...refused,
	requiredForClient: true
}) {}
class MayList extends RpcMiddleware.Service<MayList, { requires: Asker }>()(
	'Boats/list',
	refused
) {}
class MayOpen extends RpcMiddleware.Service<MayOpen, { requires: Asker }>()(
	'Boats/record',
	refused
) {}
class MayExport extends RpcMiddleware.Service<MayExport, { requires: Asker }>()(
	'Boats/export',
	refused
) {}
class MayChange extends RpcMiddleware.Service<MayChange, { requires: Asker }>()(
	'Boats/change',
	refused
) {}

const nameOf = ({ key }: Admin.Right) => key.replace('Boats/', '');
const holds =
	({ rights }: Someone) =>
	(right: Admin.Right) =>
		rights.includes(nameOf(right));

const Records = recordsOf({ session: SignedIn, person: Asker, holds });

const Owner = Schema.Struct({ id: Schema.String, name: Schema.String });
class OwnerRecord extends Records.Aggregate('Owner', { schema: Owner, right: MayChange }) {}
class Owners extends Records.Resource('Owners', {
	from: OwnerRecord,
	right: { list: MayList, record: MayOpen },
	title: 'name'
}) {}

const Boat = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	ownerId: Schema.String.pipe(Admin.refersTo(() => OwnerRecord.schema)),
	length: Schema.NullOr(Schema.Int),
	price: Schema.Int,
	berth: Schema.String,
	secret: Schema.Boolean
});

const isGuest = ({ name }: Someone) => name.startsWith('guest');
class BoatRecord extends Records.Aggregate('Boat', {
	schema: Boat,
	right: MayChange,
	sees: (person) => (isGuest(person) ? { secret: false } : {}),
	access: {
		price: { hidden: ({ person }) => isGuest(person) },
		berth: { hidden: ({ person, values }) => isGuest(person) && values.name === 'Heron' },
		ownerId: { hidden: ({ person, values }) => isGuest(person) && values.name === 'Heron' }
	}
}) {}

class Long extends Records.Lens('Long', {
	from: BoatRecord,
	right: MayOpen,
	where: () => ({ length: { gte: 10 } })
}) {}
class Dear extends Records.Lens('Dear', {
	from: BoatRecord,
	right: MayChange,
	where: () => ({ price: { gte: 100 } })
}) {}

class Boats extends Records.Resource('Boats', {
	from: BoatRecord,
	right: { list: MayList, record: MayOpen },
	title: 'name',
	search: ['name', 'berth'],
	filters: ['length', 'price', 'berth'],
	sorts: ['name', 'length', 'price', 'berth'],
	lenses: [Long, Dear],
	exports: MayExport
}) {}

const resources = Records.all(Owners, Boats);
class Harbour extends Domain.Model('Harbour', resources) {}
export class BoatsApi extends Domain.Api('BoatsApi', { model: Harbour }) {}

const allow = (right: Admin.Right) =>
	Effect.fn(function* <A, E, R>(effect: Effect.Effect<A, E, R>) {
		return yield* holds(yield* Asker)(right) ? effect : new NotAllowed({ right: nameOf(right) });
	});

const guards = Layer.mergeAll(
	Layer.succeed(SignedIn, (effect, { headers }) => {
		const name = headers['person'] ?? '';
		const rights = held.get(name) ?? [];
		return rights.includes('session')
			? Effect.provideService(effect, Asker, { id: name, name, rights })
			: new NotAllowed({ right: 'session' });
	}),
	Layer.succeed(MayList, allow(MayList)),
	Layer.succeed(MayOpen, allow(MayOpen)),
	Layer.succeed(MayExport, allow(MayExport)),
	Layer.succeed(MayChange, allow(MayChange)),
	Layer.succeed(Records.People, { now: () => Effect.succeed(null) })
);

export const openBoats = Effect.fn(function* (
	store: Layer.Layer<RecordStore> = RecordStore.layerMemory
) {
	const context = yield* Layer.build(
		resources.guards.pipe(
			Layer.provideMerge(Harbour.layer(resources.layer)),
			Layer.provide(Domain.InMemory),
			Layer.provideMerge(Layer.merge(store, guards))
		)
	);
	return (person: string, rights: readonly Held[] = RIGHTS) => {
		held.set(person, rights);
		return Effect.provideContext(
			Effect.provide(
				BoatsApi.clientInProcess,
				RpcMiddleware.layerClient(SignedIn, ({ request, next }) =>
					next({ ...request, headers: Headers.set(request.headers, 'person', person) })
				)
			),
			context
		);
	};
});
