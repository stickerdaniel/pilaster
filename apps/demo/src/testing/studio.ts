import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Latch from 'effect/Latch';
import * as Layer from 'effect/Layer';
import * as References from 'effect/References';
import * as Schema from 'effect/Schema';
import * as Admin from '#repo/core';
import { fieldTypes } from '#repo/fields';
import {
	connect,
	RecordArchived,
	RecordMissing,
	RecordStore,
	RecordUnfit,
	snapshotOf
} from '#repo/source-domain';
import { Caller, pagesOf } from '#repo/ui';
import {
	ActingPerson,
	carry,
	holds,
	MayChangeRooms,
	MayListBookings,
	MayOpenRooms
} from '../acting.ts';
import { GuardsLive, PeopleLive, Sessions } from '../acting-live.ts';
import { personWith } from '../ChoosePerson.ts';
import { Records } from '../records.ts';
import { Tables } from '../tables.ts';
import { besideThePage } from './beside-the-page.ts';
import { withRows } from './rows.ts';

export const PEOPLE = {
	office: { id: '1', name: 'Arlo Ashdown', role: 'office', teamIds: [] },
	reception: { id: '10', name: 'Bea Birch', role: 'reception', teamIds: [] }
} as const;
export type Role = keyof typeof PEOPLE;

const NOTHING = Effect.succeed(null);
const isReception = ({ person }: { readonly person: { readonly role: string } }) =>
	person.role === 'reception';

const Corridor = Schema.Struct({ id: Schema.String, name: Schema.String });

class CorridorRecord extends Records.Aggregate('Corridor', {
	schema: Corridor,
	right: MayOpenRooms,
	deletes: MayChangeRooms
}) {}

class Corridors extends Records.Resource('Corridors', {
	from: CorridorRecord,
	right: MayOpenRooms,
	title: 'name'
}) {}

const Extra = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	coins: Schema.Int,
	pieces: Schema.Int
});

const Studio = Schema.Struct({
	id: Schema.String,
	name: Schema.String.check(Schema.isNonEmpty()),
	capacity: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 500 })),
	kind: Admin.Choice({ meeting: 'Meeting room', photo: 'Photo studio' }),
	locationId: Schema.NullOr(Schema.String.pipe(Admin.refersTo(() => CorridorRecord.schema))),
	nearIds: Schema.Array(Schema.String.pipe(Admin.refersTo(() => CorridorRecord.schema)))
		.annotate({ title: 'Nearby' })
		.pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
	priceFactor: Schema.Number,
	longest: Schema.Int.annotate({
		title: 'Longest booking',
		admin: { kind: 'duration', unit: 'minutes' }
	}),
	notes: Schema.NullOr(Schema.String.annotate({ admin: { kind: 'longText' } })).pipe(
		Schema.withDecodingDefaultKey(NOTHING)
	),
	address: Schema.NullOr(Admin.Address()).pipe(Schema.withDecodingDefaultKey(NOTHING)),
	extras: Admin.Parts(Extra, { title: 'name', noun: { one: 'extra', other: 'extras' } }),
	coins: Schema.Int.annotate({ title: 'Coins per hour' }),
	status: Admin.Choice({ open: 'Open', closed: 'Closed' })
}).check(
	Schema.makeFilter(
		({ kind, capacity }) =>
			kind !== 'photo' ||
			capacity <= 10 || {
				path: ['capacity'],
				issue: 'A photo studio holds at most 10 people.'
			}
	),
	Schema.makeFilter(
		({ kind, extras }) =>
			kind !== 'photo' ||
			extras.length <= 3 || { path: ['extras'], issue: 'A photo studio has at most 3 extras.' }
	)
);

class StudioRecord extends Records.Aggregate('Studio', {
	schema: Studio,
	right: MayListBookings,
	access: { coins: { hidden: isReception }, status: { readOnly: isReception } }
}) {}

class Studios extends Records.Resource('Studios', {
	from: StudioRecord,
	right: MayListBookings,
	title: 'name',
	list: ['name', 'capacity', 'kind']
}) {}

const Plate = Schema.Struct({ id: Schema.String, name: Schema.String, text: Schema.String });

class PlateWritten extends Domain.Event('PlateWritten', snapshotOf(Plate)) {}
class WritePlate extends Domain.Command('WritePlate', {
	middleware: [ActingPerson, MayListBookings],
	input: {
		id: Schema.String,
		text: Schema.String,
		because: Schema.String.check(Schema.isNonEmpty())
	},
	events: [PlateWritten],
	rejects: [RecordMissing, RecordArchived, RecordUnfit]
}) {}

class PlateRecord extends Records.Aggregate('Plate', {
	schema: Plate,
	right: MayListBookings,
	commands: [WritePlate],
	decide: { WritePlate: (_, { text }) => ({ text }) }
}) {}

class Plates extends Records.Resource('Plates', {
	from: PlateRecord,
	right: MayListBookings,
	title: 'name',
	update: Admin.Action('WritePlate', {
		command: WritePlate,
		right: MayListBookings,
		on: PlateRecord.schema,
		title: 'Write',
		given: { id: 'id' }
	})
}) {}

const resources = Records.all(Studios, Corridors, Plates);
class House extends Domain.Model('House', resources) {}
class HouseApi extends Domain.Api('HouseApi', { model: House }) {}
class HouseAdmin extends Admin.Panel('HouseAdmin', {
	serves: HouseApi,
	resources: [Studios, Corridors, Plates],
	leftOut: [PlateRecord.Update]
}) {}

const house = connect(HouseApi);

const server = resources.guards.pipe(
	Layer.provideMerge(House.layer(resources.layer)),
	Layer.provide(Domain.InMemory),
	Layer.provide(PeopleLive),
	Layer.provideMerge(GuardsLive),
	Layer.provideMerge(Layer.mergeAll(Tables.layer, Sessions.layer)),
	Layer.provideMerge(RecordStore.layerMemory)
);

const extra = (id: string, name: string, coins: number, pieces: number) => ({
	id,
	name,
	coins,
	pieces
});
export const LAMP = extra('lamp', 'Softbox lamp', 2, 4);
export const BACKDROP = extra('backdrop', 'White backdrop', 3, 1);
export const RING = extra('ring', 'Ring light', 4, 1);
export const STAND = extra('stand', 'Tripod', 5, 2);

export const FIRST = {
	name: 'Amber Studio',
	capacity: 12,
	kind: 'meeting',
	locationId: 'corridor',
	nearIds: [],
	priceFactor: 1.25,
	longest: 180,
	notes: null,
	address: null,
	extras: [LAMP, BACKDROP],
	coins: 40,
	status: 'open'
} as const;

export const openHouse = Effect.gen(function* () {
	const services = yield* Layer.build(server).pipe(
		Effect.provideService(References.MinimumLogLevel, 'Warn')
	);
	const { persons } = yield* Effect.provide(Tables, services);
	let seq = 0;
	const rank = Effect.fn(function* (role: Role, now: Role | 'caretaker') {
		const row = { ...PEOPLE[role], role: now };
		yield* persons.write([{ id: row.id, row, stream: 'script', seq: (seq += 1) }]);
	});
	yield* Effect.forEach(Object.keys(PEOPLE) as readonly Role[], (role) => rank(role, role));
	const line = yield* Latch.make(true);
	const inProcess = besideThePage(HouseApi, services);
	const clientFor = (role: Role) =>
		Effect.map(
			Effect.provide(
				HouseApi.clientInProcess,
				Layer.merge(
					Layer.succeedContext(services),
					carry(Effect.succeed(`${PEOPLE[role].id}:script`))
				)
			),
			(client) => withRows(client, HouseApi, services)
		);
	const clients = { office: yield* clientFor('office'), reception: yield* clientFor('reception') };
	const client = clients.office;
	const asCaller = Layer.unwrap(
		Effect.map(Caller, ({ token }) =>
			inProcess.pipe(Layer.provide(carry(Effect.andThen(Latch.await(line), token))))
		)
	);
	const views = pagesOf(HouseAdmin, {
		title: 'House',
		fieldTypes,
		sources: house
			.sources(Studios, Corridors, Plates)
			.pipe(Layer.provide(house.layer), Layer.provide(asCaller)),
		person: personWith,
		holds,
		account: ({ name }) => ({ name, detail: 'House' })
	});
	for (const [id, name] of [
		['corridor', 'Amber Corridor'],
		['terrace', 'Ember Terrace'],
		['hall', 'Slate Hall']
	] as const) {
		const { commits } = yield* client.CreateCorridor({ id, name });
		yield* client.CorridorDetails({ id }, { atLeast: commits });
	}
	type Changes = Parameters<typeof client.UpdateStudio>[0]['changes'];
	const found = (commits?: Parameters<typeof client.StudioDetails>[1]) =>
		Effect.flatMap(client.StudioDetails({ id: 's' }, commits), (studio) =>
			studio ? Effect.succeed(studio) : Effect.die(new Error('no studio'))
		);
	const add = (given: Partial<Parameters<typeof client.CreateStudio>[0]> = {}) =>
		Effect.gen(function* () {
			const { commits } = yield* client.CreateStudio({ ...FIRST, ...given, id: 's' });
			yield* found({ atLeast: commits });
		});
	const change = (changes: Changes, role: Role = 'office') =>
		Effect.gen(function* () {
			const { record } = yield* found();
			const { commits } = yield* clients[role].UpdateStudio({
				id: 's',
				revision: record.revision ?? 0,
				changes
			});
			yield* found({ atLeast: commits });
		});
	return { client, views, rank, line, add, change, found };
});
