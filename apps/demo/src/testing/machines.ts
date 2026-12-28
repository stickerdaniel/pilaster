import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Schema from 'effect/Schema';
import * as Admin from '#repo/core';
import { fieldTypes } from '#repo/fields';
import { connect, RecordStore } from '#repo/source-domain';
import { Caller, pagesOf } from '#repo/ui';
import { carry, holds, MayChangeRooms, MayOpenRooms } from '../acting.ts';
import { GuardsLive, Sessions } from '../acting-live.ts';
import { personWith } from '../ChoosePerson.ts';
import { FilesLive } from '../files.ts';
import { Records } from '../records.ts';
import { Tables } from '../tables.ts';
import { button, visit } from './app.ts';
import { within } from './forms.ts';

const OFFICE = '1';

const Picture = Schema.Struct({
	id: Schema.String,
	about: Schema.String,
	file: Schema.NullOr(Admin.Attachment({ accept: ['image/*'], most: '5 MB' }))
});

class MachineRecord extends Records.Aggregate('Machine', {
	schema: Schema.Struct({
		id: Schema.String,
		name: Schema.String,
		manual: Schema.NullOr(Admin.Attachment({ accept: ['application/pdf'], most: '20 MB' })),
		pictures: Admin.Parts(Picture, { title: 'about' })
	}),
	right: MayChangeRooms
}) {}

class Machines extends Records.Resource('Machines', {
	from: MachineRecord,
	right: MayOpenRooms,
	title: 'name'
}) {}

const resources = Records.all(Machines);
class Hall extends Domain.Model('Hall', resources) {}
class HallApi extends Domain.Api('HallApi', { model: Hall }) {}
class HallAdmin extends Admin.Panel('HallAdmin', { serves: HallApi, resources: [Machines] }) {}

const hall = connect(HallApi);

const server = resources.guards.pipe(
	Layer.provideMerge(Hall.layer(resources.layer)),
	Layer.provide(Domain.InMemory),
	Layer.provide(FilesLive),
	Layer.provideMerge(GuardsLive),
	Layer.provideMerge(Layer.mergeAll(Tables.layer, Sessions.layer)),
	Layer.provideMerge(RecordStore.layerMemory)
);

export const openHall = Effect.gen(function* () {
	const services = yield* Layer.build(server);
	const { persons } = yield* Effect.provide(Tables, services);
	const row = { id: OFFICE, name: 'Arlo Ashdown', role: 'office', teamIds: [] } as const;
	yield* persons.write([{ id: OFFICE, row, stream: 'script', seq: 1 }]);
	const inProcess = HallApi.layerClientInProcess.pipe(
		Layer.provide(Layer.succeedContext(services))
	);
	const client = yield* Effect.provide(
		HallApi.clientInProcess,
		Layer.merge(Layer.succeedContext(services), carry(Effect.succeed(`${OFFICE}:script`)))
	);
	const asCaller = Layer.unwrap(
		Effect.map(Caller, ({ token }) => inProcess.pipe(Layer.provide(carry(token))))
	);
	const views = pagesOf(HallAdmin, {
		title: 'Hall',
		fieldTypes,
		sources: hall.sources(Machines).pipe(Layer.provide(hall.layer), Layer.provide(asCaller)),
		person: personWith,
		holds,
		account: ({ name }) => ({ name, detail: 'Hall' })
	});
	const open = Effect.fn(function* (url: string) {
		const session = yield* visit('', { url, person: OFFICE, views });
		yield* session.answered;
		const press = (name: string) =>
			Effect.andThen(session.click(within(button(name))), session.answered);
		return { ...session, press };
	});
	return { client, open };
});
