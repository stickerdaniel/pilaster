import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as HttpEffect from 'effect/http/HttpEffect';
import * as Layer from 'effect/Layer';
import * as Schema from 'effect/Schema';
import * as Admin from '#repo/core';
import { fieldTypes } from '#repo/fields';
import {
	connect,
	FileRefused,
	RecordArchived,
	RecordMissing,
	RecordStore,
	snapshotOf
} from '#repo/source-domain';
import { FolderFiles } from '#repo/source-domain/files';
import { Caller, pagesOf } from '#repo/ui';
import { ActingPerson, carry, holds, MayChangeRooms, MayOpenRooms } from '../acting.ts';
import { endSessionsOf, GuardsLive, PeopleLive, Sessions } from '../acting-live.ts';
import { personWith } from '../ChoosePerson.ts';
import { FilesLive } from '../files.ts';
import { Records } from '../records.ts';
import { Tables } from '../tables.ts';
import { besideThePage } from './beside-the-page.ts';
import { button, visit } from './app.ts';
import { within } from './forms.ts';
import { withRows } from './rows.ts';
import { stubUploads } from './uploads.ts';

const OFFICE = '1';

const Picture = Schema.Struct({
	id: Schema.String,
	about: Schema.String,
	year: Schema.NullOr(Schema.Int),
	file: Schema.NullOr(Admin.Attachment({ accept: ['image/*'], most: '5 MB' }))
});

const Drawing = Schema.Struct({
	id: Schema.String,
	title: Schema.String.check(Schema.isNonEmpty()),
	file: Schema.NullOr(Admin.Attachment({ accept: ['image/*'], most: '5 MB' }))
});

const Defect = Schema.Struct({
	id: Schema.String,
	text: Schema.String,
	minutes: Schema.NullOr(Schema.Int),
	photo: Schema.NullOr(Admin.Attachment({ accept: ['image/*'], most: '5 MB' }))
});

const Machine = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	manual: Schema.NullOr(Admin.Attachment({ accept: ['application/pdf'], most: '20 MB' })),
	pictures: Admin.Parts(Picture, { title: 'file', most: 12 }),
	drawings: Admin.Parts(Drawing, { title: 'file' }),
	defects: Admin.Parts(Defect, { title: 'text' })
});

class MachineChecked extends Domain.Event('MachineChecked', snapshotOf(Machine)) {}

class CheckMachine extends Domain.Command('CheckMachine', {
	middleware: [ActingPerson, MayChangeRooms],
	input: { id: Schema.String, protocol: Schema.optionalKey(Machine.fields.manual) },
	events: [MachineChecked],
	rejects: [RecordMissing, RecordArchived, FileRefused]
}) {}

const onlyOffice = {
	readOnly: ({ person }: { readonly person: { readonly role: string } }) => person.role !== 'office'
};

class MachineRecord extends Records.Aggregate('Machine', {
	schema: Machine,
	right: MayOpenRooms,
	access: { manual: onlyOffice, pictures: onlyOffice },
	commands: [CheckMachine],
	decide: { CheckMachine: (_, { protocol = null }) => ({ manual: protocol }) }
}) {}

class Check extends Admin.Action('Check', {
	command: CheckMachine,
	right: MayChangeRooms,
	on: Machine,
	many: true,
	title: 'Check',
	titleOfMany: (count) => `Check ${count} machines`,
	given: { id: 'id' },
	done: 'checked'
}) {}

class Machines extends Records.Resource('Machines', {
	from: MachineRecord,
	right: MayOpenRooms,
	title: 'name',
	copies: true,
	actions: [Check]
}) {}

const resources = Records.all(Machines);
class Hall extends Domain.Model('Hall', resources) {}
class HallApi extends Domain.Api('HallApi', { model: Hall }) {}
class HallAdmin extends Admin.Panel('HallAdmin', { serves: HallApi, resources: [Machines] }) {}

const hall = connect(HallApi);

const server = resources.guards.pipe(
	Layer.provideMerge(Hall.layer(resources.layer)),
	Layer.provide(Domain.InMemory),
	Layer.provideMerge(FilesLive),
	Layer.provide(PeopleLive),
	Layer.provideMerge(GuardsLive),
	Layer.provideMerge(Layer.mergeAll(Tables.layer, Sessions.layer)),
	Layer.provideMerge(RecordStore.layerMemory)
);

export const openHall = Effect.gen(function* () {
	const services = yield* Layer.build(server);
	const { persons } = yield* Effect.provide(Tables, services);
	const takeRole = (role: 'office' | 'caretaker' | 'porter', seq = 2) =>
		persons.write([
			{
				id: OFFICE,
				row: { id: OFFICE, name: 'Arlo Ashdown', role, teamIds: [] },
				stream: 'script',
				seq
			}
		]);
	yield* takeRole('office', 1);
	const { answer } = yield* Effect.provide(FolderFiles, services);
	const uploads = yield* stubUploads((request) =>
		HttpEffect.toWebHandler(answer)(request).then(({ status }) => status)
	);
	const inProcess = besideThePage(HallApi, services);
	const client = withRows(
		yield* Effect.provide(
			HallApi.clientInProcess,
			Layer.merge(Layer.succeedContext(services), carry(Effect.succeed(`${OFFICE}:script`)))
		),
		HallApi,
		services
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
		const pressButton = (name: string) =>
			Effect.andThen(session.click(within(button(name))), session.answered);
		return { ...session, pressButton };
	});
	const endSessions = Effect.provide(endSessionsOf(OFFICE), services);
	return { client, open, uploads, takeRole, endSessions };
});
