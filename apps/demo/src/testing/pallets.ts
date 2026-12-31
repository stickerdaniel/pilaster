import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as References from 'effect/References';
import * as Schema from 'effect/Schema';
import * as Admin from '#repo/core';
import { fieldTypes } from '#repo/fields';
import { connect, RecordStore } from '#repo/source-domain';
import { Caller, pagesOf } from '#repo/ui';
import { carry, holds, MayChangeRooms, MayOpenRooms } from '../acting.ts';
import { GuardsLive, Sessions } from '../acting-live.ts';
import { personWith } from '../ChoosePerson.ts';
import { Records } from '../records.ts';
import { Tables } from '../tables.ts';
import { besideThePage } from './beside-the-page.ts';
import { visit } from './app.ts';
import { withRows } from './rows.ts';
import { PEOPLE, type Role } from './yard.ts';

class DepotRecord extends Records.Aggregate('Depot', {
	schema: Schema.Struct({ id: Schema.String, name: Schema.String }),
	right: MayOpenRooms
}) {}

class Depots extends Records.Resource('Depots', {
	from: DepotRecord,
	right: MayOpenRooms,
	title: 'name'
}) {}

const code = Schema.String.pipe(
	Schema.withDecodingDefaultKey(Effect.sync(() => crypto.randomUUID()))
);
const packedAt = Schema.Int.annotate({ admin: { kind: 'dateTime' } }).pipe(
	Schema.withDecodingDefaultKey(Effect.sync(() => Date.now()))
);
const depot = Schema.String.pipe(Admin.refersTo(() => DepotRecord.schema));

const Pallet = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	code,
	depotId: Schema.NullOr(depot),
	nextId: Schema.NullOr(
		Schema.String.annotate({ admin: { relation: () => DepotRecord.schema, follows: ['depotId'] } })
	),
	stopIds: Schema.Array(depot),
	loads: Admin.Parts(Schema.Struct({ id: Schema.String, name: Schema.String, packedAt }), {
		title: 'name'
	})
});

const secret: Admin.Rule<{ readonly role: string }, { readonly name: string }> = {
	hidden: ({ person, values }) =>
		person.role !== 'office' && values.name?.startsWith('Secret') === true
};

class PalletRecord extends Records.Aggregate('Pallet', {
	schema: Pallet,
	right: MayOpenRooms,
	deletes: MayChangeRooms,
	access: { nextId: secret, stopIds: secret }
}) {}

class Pallets extends Records.Resource('Pallets', {
	from: PalletRecord,
	right: MayOpenRooms,
	title: 'name',
	copies: true
}) {}

const resources = Records.all(Pallets, Depots);
class Dock extends Domain.Model('Dock', resources) {}
class DockApi extends Domain.Api('DockApi', { model: Dock }) {}
class DockAdmin extends Admin.Panel('DockAdmin', {
	serves: DockApi,
	resources: [Pallets, Depots]
}) {}

const dock = connect(DockApi);

const server = resources.guards.pipe(
	Layer.provideMerge(Dock.layer(resources.layer)),
	Layer.provide(Domain.InMemory),
	Layer.provideMerge(GuardsLive),
	Layer.provideMerge(Layer.mergeAll(Tables.layer, Sessions.layer)),
	Layer.provideMerge(RecordStore.layerMemory)
);

export const openDock = Effect.gen(function* () {
	const services = yield* Layer.build(server).pipe(
		Effect.provideService(References.MinimumLogLevel, 'Warn')
	);
	const { persons } = yield* Effect.provide(Tables, services);
	yield* persons.write(
		Object.values(PEOPLE).map((row) => ({ id: row.id, row, stream: 'script', seq: 1 }))
	);
	const inProcess = besideThePage(DockApi, services);
	const client = withRows(
		yield* Effect.provide(
			DockApi.clientInProcess,
			Layer.merge(
				Layer.succeedContext(services),
				carry(Effect.succeed(`${PEOPLE.office.id}:script`))
			)
		),
		DockApi,
		services
	);
	const asCaller = Layer.unwrap(
		Effect.map(Caller, ({ token }) => inProcess.pipe(Layer.provide(carry(token))))
	);
	const views = pagesOf(DockAdmin, {
		title: 'Dock',
		fieldTypes,
		sources: dock.sources(Pallets, Depots).pipe(Layer.provide(dock.layer), Layer.provide(asCaller)),
		person: personWith,
		holds,
		account: ({ name }) => ({ name, detail: 'Dock' })
	});
	const open = Effect.fn(function* (url: string, role: Role = 'office') {
		const session = yield* visit('', { url, person: PEOPLE[role].id, views, measured: true });
		yield* session.answered;
		return session;
	});
	return { client, open };
});
