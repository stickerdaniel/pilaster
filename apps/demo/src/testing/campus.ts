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
import { ActingPerson, carry, CurrentPerson, holds, MayOpenRooms } from '../acting.ts';
import { endSessionsOf, GuardsLive, Sessions } from '../acting-live.ts';
import { Records } from '../records.ts';
import { Tables } from '../tables.ts';
import { besideThePage } from './beside-the-page.ts';
import { withRows } from './rows.ts';
import { PEOPLE } from './stall.ts';

const right = MayOpenRooms;

const Building = Schema.Struct({ id: Schema.String, name: Schema.String });
class BuildingRecord extends Records.Aggregate('Building', {
	schema: Building,
	right
}) {}
class Buildings extends Records.Resource('Buildings', {
	from: BuildingRecord,
	right,
	title: 'name'
}) {}
const buildingId = Schema.String.pipe(Admin.refersTo(() => BuildingRecord.schema));

const Room = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	buildingId,
	state: Admin.Choice({ closed: 'Closed', open: 'Open' })
});
class RoomRecord extends Records.Aggregate('Room', {
	schema: Room,
	right
}) {}
class Rooms extends Records.Resource('Rooms', {
	from: RoomRecord,
	right,
	title: 'name',
	lists: [{ of: (): Admin.AnyResource => Courses, through: 'roomId' }]
}) {}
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
			has: { taken: { through: 'roomId' } },
			where: ({ record }) => ({ state: 'open', buildingId: record.buildingId, taken: false })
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

const Hall = Schema.Struct({ id: Schema.String, name: Schema.String, seats: Schema.Int });
class HallRecord extends Records.Aggregate('Hall', {
	schema: Hall,
	right
}) {}
class Halls extends Records.Resource('Halls', {
	from: HallRecord,
	right,
	title: 'name',
	inMenu: false
}) {}
const hallId = Schema.String.pipe(Admin.refersTo(() => HallRecord.schema));
const sideId = Schema.String.annotate({ title: 'Side' }).pipe(
	Admin.refersTo(() => HallRecord.schema)
);
const Talk = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	people: Schema.Int,
	hallId: Schema.NullOr(hallId),
	sideId: Schema.NullOr(sideId)
});
class TalkRecord extends Records.Aggregate('Talk', {
	schema: Talk,
	right,
	offers: {
		hallId: { follows: ['people'], where: ({ record }) => ({ seats: { gte: record.people } }) },
		sideId: { follows: ['hallId'], where: ({ record }) => ({ id: record.hallId ?? '' }) }
	}
}) {}
class Talks extends Records.Resource('Talks', {
	from: TalkRecord,
	right,
	title: 'name',
	inMenu: false
}) {}

const overlapping = {
	follows: ['from', 'to'],
	has: {
		taken: {
			through: 'hallId',
			where: ({ record }: { readonly record: { readonly from: number; readonly to: number } }) => ({
				from: { lt: record.to },
				to: { gt: record.from }
			})
		}
	},
	where: () => ({ taken: false })
} as const;
const Lesson = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	from: Schema.Int,
	to: Schema.Int,
	hallId: Schema.NullOr(hallId),
	sideId: Schema.NullOr(sideId)
});
class LessonRecord extends Records.Aggregate('Lesson', {
	schema: Lesson,
	right,
	offers: {
		hallId: { ...overlapping, because: 'A hall has one lesson at a time.' },
		sideId: overlapping
	}
}) {}
class Lessons extends Records.Resource('Lessons', {
	from: LessonRecord,
	right,
	title: 'name',
	list: ['name', 'from', 'to', 'hallId'],
	editInList: ['from', 'to'],
	inMenu: false
}) {}

const made = [Courses, Rooms, Buildings, Talks, Lessons, Halls] as const;
const resources = Records.all(...made);
class Campus extends Domain.Model('Campus', resources) {}
class CampusApi extends Domain.Api('CampusApi', { model: Campus }) {}
class CampusAdmin extends Admin.Panel('CampusAdmin', {
	serves: CampusApi,
	resources: made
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
const LOGIC = {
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
	const inProcess = besideThePage(CampusApi, services);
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
		sources: campus.sources(...made).pipe(Layer.provide(campus.layer), Layer.provide(asCaller)),
		person: CurrentPerson,
		holds,
		account: ({ name }) => ({ name, detail: 'Campus' })
	});
	yield* client.CreateBuilding({ id: 'north', name: 'North' });
	yield* client.CreateBuilding({ id: 'south', name: 'South' });
	const rooms = yield* Effect.forEach(ROOMS, ([id, name, buildingId, state]) =>
		client.CreateRoom({ id, name, buildingId, state })
	);
	const { commits } = yield* client.CreateCourse(LOGIC);
	const atLeast = [...rooms.flatMap((each) => each.commits), ...commits];
	yield* client.CourseDetails({ id: LOGIC.id }, { atLeast });
	const edit = (changes: Parameters<typeof client.UpdateCourse>[0]['changes'], revision: number) =>
		Effect.andThen(client.UpdateCourse({ id: LOGIC.id, revision, changes }), ({ commits }) =>
			client.CourseDetails({ id: LOGIC.id }, { atLeast: commits })
		);
	const close = (id: string) =>
		Effect.andThen(
			client.UpdateRoom({ id, revision: 1, changes: { state: 'closed' } }),
			({ commits }) => client.RoomDetails({ id }, { atLeast: commits })
		);
	const talkIn = Effect.fn(function* (
		hallId: string,
		halls: ReadonlyArray<readonly [name: string, seats: number]>,
		sideId: string | null = null
	) {
		yield* Effect.forEach(halls, ([name, seats]) => client.CreateHall({ id: name, name, seats }));
		const talk = { id: 'talk', name: 'Talk', people: 10, hallId, sideId };
		const { commits } = yield* client.CreateTalk(talk);
		yield* client.TalkDetails({ id: 'talk' }, { atLeast: commits });
	});
	const lessonIn = Effect.fn(function* (id: string, hallId: string | null, from: number) {
		const lesson = { id, name: id, from, to: from + 1, hallId, sideId: null };
		const { commits } = yield* client.CreateLesson(lesson);
		yield* client.LessonDetails({ id }, { atLeast: commits });
	});
	const found = Effect.map(client.CourseDetails({ id: LOGIC.id }), (details) => details);
	const endSessions = (person: string) => Effect.provide(endSessionsOf(person), services);
	return { client, views, edit, close, found, talkIn, lessonIn, endSessions };
});
