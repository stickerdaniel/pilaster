import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as References from 'effect/References';
import * as Schema from 'effect/Schema';
import * as Admin from '#repo/core';
import { fieldTypes } from '#repo/fields';
import {
	connect,
	FieldClosed,
	RecordArchived,
	RecordMissing,
	RecordStore,
	RecordUnfit,
	ReferenceRefused,
	snapshotOf
} from '#repo/source-domain';
import { Caller, pagesOf } from '#repo/ui';
import { ActingPerson, carry, holds, MayOpenRooms } from '../acting.ts';
import { GuardsLive, Sessions } from '../acting-live.ts';
import { personWith } from '../ChoosePerson.ts';
import { Records } from '../records.ts';
import { Tables } from '../tables.ts';
import { visit } from './app.ts';
import { withRows } from './rows.ts';
import { PEOPLE, type Role } from './yard.ts';

const right = MayOpenRooms;

class BuildingRecord extends Records.Aggregate('Building', {
	schema: Schema.Struct({ id: Schema.String, name: Schema.String }),
	right
}) {}
class Buildings extends Records.Resource('Buildings', {
	from: BuildingRecord,
	right,
	title: 'name'
}) {}
const buildingId = Schema.String.pipe(Admin.refersTo(() => BuildingRecord.schema));

class RoomRecord extends Records.Aggregate('Room', {
	schema: Schema.Struct({
		id: Schema.String,
		name: Schema.String,
		buildingId,
		state: Admin.Choice({ closed: 'Closed', open: 'Open' })
	}),
	right
}) {}
class Rooms extends Records.Resource('Rooms', { from: RoomRecord, right, title: 'name' }) {}
const roomId = Schema.String.pipe(Admin.refersTo(() => RoomRecord.schema));

const Course = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	buildingId,
	roomId: Schema.NullOr(roomId),
	exams: Admin.Parts(
		Schema.Struct({
			id: Schema.String,
			name: Schema.String,
			buildingId,
			roomId: Schema.NullOr(roomId)
		}),
		{ title: 'name' }
	)
});

class CourseSeated extends Domain.Event('CourseSeated', snapshotOf(Course)) {}
class SeatCourse extends Domain.Command('SeatCourse', {
	middleware: [ActingPerson, right],
	input: { id: Schema.String, roomId },
	events: [CourseSeated],
	rejects: [RecordMissing, RecordArchived, FieldClosed, ReferenceRefused, RecordUnfit]
}) {}

class CourseRecord extends Records.Aggregate('Course', {
	schema: Course,
	right,
	offers: {
		roomId: {
			follows: ['buildingId'],
			where: ({ record }) => ({ state: 'open', buildingId: record.buildingId })
		},
		'exams.roomId': {
			follows: ['buildingId'],
			where: ({ record }) => ({ state: 'open', buildingId: record.buildingId })
		}
	},
	commands: [SeatCourse],
	decide: { SeatCourse: (_, { roomId }) => ({ roomId }) }
}) {}

class Seat extends Admin.Action('Seat', {
	command: SeatCourse,
	right,
	on: CourseRecord.schema,
	title: 'Seat',
	submit: 'Seat course',
	given: { id: 'id' }
}) {}

class Courses extends Records.Resource('Courses', {
	from: CourseRecord,
	right,
	title: 'name',
	list: ['name', 'buildingId', 'roomId'],
	filters: ['roomId'],
	editInList: ['buildingId', 'roomId'],
	actions: [Seat],
	copies: true
}) {}

const resources = Records.all(Courses, Rooms, Buildings);
class Campus extends Domain.Model('Campus', resources) {}
class CampusApi extends Domain.Api('CampusApi', { model: Campus }) {}
class CampusAdmin extends Admin.Panel('CampusAdmin', {
	serves: CampusApi,
	resources: [Courses, Rooms, Buildings]
}) {}
const campus = connect(CampusApi);

const server = resources.guards.pipe(
	Layer.provideMerge(Campus.layer(resources.layer)),
	Layer.provide(Domain.InMemory),
	Layer.provideMerge(GuardsLive),
	Layer.provideMerge(Layer.mergeAll(Tables.layer, Sessions.layer)),
	Layer.provideMerge(RecordStore.layerMemory)
);

const ROOMS = [
	['lab', 'Lab', 'north', 'open'],
	['aula', 'Aula', 'north', 'open'],
	['attic', 'Attic', 'north', 'closed'],
	['studio', 'Studio', 'south', 'open'],
	['cellar', 'Cellar', 'south', 'closed']
] as const;
export const LOGIC = {
	id: 'logic',
	name: 'Logic',
	buildingId: 'north',
	roomId: 'lab',
	exams: []
} as const;

export const openCampus = Effect.gen(function* () {
	const services = yield* Layer.build(server).pipe(
		Effect.provideService(References.MinimumLogLevel, 'Warn')
	);
	const { persons } = yield* Effect.provide(Tables, services);
	yield* persons.write(
		Object.values(PEOPLE).map((row) => ({ id: row.id, row, stream: 'script', seq: 1 }))
	);
	const inProcess = CampusApi.layerClientInProcess.pipe(
		Layer.provide(Layer.succeedContext(services))
	);
	const client = withRows(
		yield* Effect.provide(
			CampusApi.clientInProcess,
			Layer.merge(
				Layer.succeedContext(services),
				carry(Effect.succeed(`${PEOPLE.office.id}:script`))
			)
		),
		CampusApi,
		services
	);
	const asCaller = Layer.unwrap(
		Effect.map(Caller, ({ token }) => inProcess.pipe(Layer.provide(carry(token))))
	);
	const views = pagesOf(CampusAdmin, {
		title: 'Campus',
		fieldTypes,
		sources: campus
			.sources(Courses, Rooms, Buildings)
			.pipe(Layer.provide(campus.layer), Layer.provide(asCaller)),
		person: personWith,
		holds,
		account: ({ name }) => ({ name, detail: 'Campus' })
	});
	yield* client.CreateBuilding({ id: 'north', name: 'North' });
	yield* client.CreateBuilding({ id: 'south', name: 'South' });
	const made = yield* Effect.forEach(ROOMS, ([id, name, buildingId, state]) =>
		client.CreateRoom({ id, name, buildingId, state })
	);
	const { commits } = yield* client.CreateCourse(LOGIC);
	const atLeast = [...made.flatMap((each) => each.commits), ...commits];
	yield* client.CourseDetails({ id: LOGIC.id }, { atLeast });
	const open = Effect.fn(function* (url: string, role: Role = 'office') {
		const session = yield* visit('', { url, person: PEOPLE[role].id, views, measured: true });
		yield* session.answered;
		return session;
	});
	const edit = (changes: Parameters<typeof client.UpdateCourse>[0]['changes'], revision: number) =>
		Effect.andThen(client.UpdateCourse({ id: LOGIC.id, revision, changes }), ({ commits }) =>
			client.CourseDetails({ id: LOGIC.id }, { atLeast: commits })
		);
	const close = (id: string) =>
		Effect.andThen(
			client.UpdateRoom({ id, revision: 1, changes: { state: 'closed' } }),
			({ commits }) => client.RoomDetails({ id }, { atLeast: commits })
		);
	const found = Effect.map(client.CourseDetails({ id: LOGIC.id }), (details) => details);
	return { client, open, edit, close, found };
});
