import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as References from 'effect/References';
import * as Schema from 'effect/Schema';
import * as Admin from '#repo/core/internal';
import { RecordStore } from '../index.ts';
import { carry, guardsLive, MayBorrow, MaySeeShelves, Records, type PersonId } from './workshop.ts';

const Building = Schema.Struct({ id: Schema.String, name: Schema.String });
class BuildingRecord extends Records.Aggregate('Building', {
	schema: Building,
	right: MaySeeShelves
}) {}

const Task = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	hidden: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false)))
});
class TaskRecord extends Records.Aggregate('Task', {
	schema: Task,
	right: MaySeeShelves,
	deletes: MaySeeShelves,
	ordered: true,
	sees: ({ role }) => (role === 'staff' ? {} : { hidden: false })
}) {}

const Course = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	buildingId: Schema.String.pipe(Admin.refersTo(() => BuildingRecord.schema))
});
class CourseRecord extends Records.Aggregate('Course', {
	schema: Course,
	right: MaySeeShelves,
	ordered: { within: 'buildingId' }
}) {}

class Buildings extends Records.Resource('Buildings', {
	from: BuildingRecord,
	right: MayBorrow,
	title: 'name'
}) {}

const right = MayBorrow;
const schoolAt = (version: number) => {
	class Tasks extends Records.Resource('Tasks', {
		from: TaskRecord,
		right,
		title: 'name',
		search: ['name'],
		filters: ['hidden'],
		sorts: ['name'],
		imports: MaySeeShelves,
		version
	}) {}
	class Courses extends Records.Resource('Courses', {
		from: CourseRecord,
		right,
		title: 'name',
		sorts: ['name'],
		version
	}) {}
	const resources = Records.all(Buildings, Tasks, Courses);
	class School extends Domain.Model('School', resources) {}
	class SchoolApi extends Domain.Api('SchoolApi', { model: School }) {}
	const live = resources.guards.pipe(
		Layer.provideMerge(School.layer(resources.layer)),
		Layer.provideMerge(guardsLive)
	);
	return { SchoolApi, Tasks, Courses, live };
};

export const openSchool = Effect.fn(function* ({
	store = RecordStore.layerMemory,
	host = Domain.InMemory,
	version = 0
}: {
	readonly store?: Layer.Layer<RecordStore>;
	readonly host?: typeof Domain.InMemory;
	readonly version?: number;
} = {}) {
	const { SchoolApi, live, Tasks, Courses } = schoolAt(version);
	const context = yield* Layer.build(
		live.pipe(Layer.provide(host), Layer.provideMerge(store))
	).pipe(Effect.provideService(References.MinimumLogLevel, 'Warn'));
	const as = (person: PersonId) =>
		SchoolApi.clientInProcess.pipe(Effect.provide(carry(person)), Effect.provideContext(context));
	const [ada, bo, gil, pia] = yield* Effect.all([as('ada'), as('bo'), as('gil'), as('pia')]);
	const here = <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.provide(effect, context);
	return { ada, bo, gil, pia, here, Tasks, Courses };
});
