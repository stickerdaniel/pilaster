import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as References from 'effect/References';
import * as Schema from 'effect/Schema';
import * as Admin from '#repo/core/internal';
import { RecordStore } from '../index.ts';
import { carry, guardsLive, MayBorrow, MaySeeShelves, Records, type PersonId } from './workshop.ts';
import { Hosted } from './hosted.ts';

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
const Course = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	buildingId: Schema.String.pipe(Admin.refersTo(() => BuildingRecord.schema))
});

class Buildings extends Records.Resource('Buildings', {
	from: BuildingRecord,
	right: MayBorrow,
	title: 'name'
}) {}

const right = MayBorrow;
export type Commits = ReadonlyArray<{ readonly stream: string; readonly version: number }>;

export const later = <A, E, R>(change: Effect.Effect<A, E, R>) =>
	Effect.tap(change, () => Effect.sleep('3 millis'));

interface Release {
	readonly version?: number;
	readonly isOrdered?: boolean;
	readonly within?: 'buildingId' | null;
}

const schoolAt = ({ version = 0, isOrdered = true, within: parent = 'buildingId' }: Release) => {
	const all = (isOrdered ? { ordered: true } : {}) as { readonly ordered: true };
	const within = (isOrdered ? { ordered: parent === null ? true : { within: parent } } : {}) as {
		readonly ordered: { readonly within: 'buildingId' };
	};
	class TaskRecord extends Records.Aggregate('Task', {
		schema: Task,
		right: MaySeeShelves,
		deletes: MaySeeShelves,
		sees: ({ role }) => (role === 'staff' ? {} : { hidden: false }),
		...all
	}) {}
	class CourseRecord extends Records.Aggregate('Course', {
		schema: Course,
		right: MaySeeShelves,
		deletes: MaySeeShelves,
		offers: { buildingId: { where: () => ({ name: { notIn: ['closed'] } }) } },
		access: { buildingId: { hidden: ({ person }) => person.role === 'guest' } },
		...within
	}) {}
	class Tasks extends Records.Resource('Tasks', {
		from: TaskRecord,
		right,
		title: 'name',
		search: ['name'],
		filters: ['hidden'],
		sorts: ['name'],
		imports: MaySeeShelves,
		exports: MaySeeShelves,
		onMany: ['Archive', 'Restore'],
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
	return { SchoolApi, TaskRecord, Tasks, Courses, live };
};

export const openSchool = Effect.fn(function* ({
	store = RecordStore.layerMemory,
	host = Domain.InMemory,
	...release
}: Release & {
	readonly store?: Layer.Layer<RecordStore, unknown>;
	readonly host?: typeof Domain.InMemory;
} = {}) {
	const { SchoolApi, live, TaskRecord, Tasks, Courses } = schoolAt(release);
	const context = yield* Layer.build(
		live.pipe(Layer.provide(host), Layer.provideMerge(store))
	).pipe(
		Effect.provideService(Hosted, SchoolApi.model),
		Effect.provideService(References.MinimumLogLevel, 'Warn')
	);
	const as = (person: PersonId) =>
		SchoolApi.clientInProcess.pipe(Effect.provide(carry(person)), Effect.provideContext(context));
	const [ada, bo, gil, pia] = yield* Effect.all([as('ada'), as('bo'), as('gil'), as('pia')]);
	const listed = <F extends object>(resource: unknown, filters: F) =>
		({
			search: '',
			filters,
			sort: Admin.startOrder(resource as Admin.AnyResource, filters) as {
				readonly by: 'listPlace';
				readonly descending: boolean;
			},
			take: 25,
			after: null
		}) as const;
	const tasks = (
		atLeast: Commits,
		client = ada,
		filters: { readonly hidden?: readonly boolean[]; readonly archived?: readonly boolean[] } = {}
	) =>
		Effect.map(client.TaskPage(listed(Tasks, filters), { atLeast }), ({ entries }) =>
			entries.map(({ record }) => String(record.id))
		);
	const courses = (atLeast: Commits, buildingId: string) =>
		Effect.map(
			ada.CoursePage(listed(Courses, { buildingId: [buildingId] }), { atLeast }),
			({ entries }) => entries.map(({ record }) => String(record.id))
		);
	const createTasks = Effect.fn(function* (...ids: readonly string[]) {
		const made: Commits[] = [];
		for (const id of ids) made.push((yield* later(ada.CreateTask({ id, name: id }))).commits);
		return made.flat();
	});
	const createCourses = Effect.fn(function* (...pairs: ReadonlyArray<readonly [string, string]>) {
		const made: Commits[] = [];
		for (const id of new Set(pairs.map(([, building]) => building)))
			yield* ada.CreateBuilding({ id, name: id });
		for (const [id, buildingId] of pairs)
			made.push((yield* later(ada.CreateCourse({ id, name: id, buildingId }))).commits);
		return made.flat();
	});
	const here = <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.provide(effect, context);
	const placed = (id: string, place: string) =>
		here(
			Effect.gen(function* () {
				const records = yield* TaskRecord;
				const held = (yield* records.get(id)) as unknown as { readonly record: never };
				const by = { id: 'ada', name: 'Ada' };
				const { stream, version } = yield* records.import(
					id,
					[new TaskRecord.Reordered({ record: held.record, by, place })],
					{ commandId: `place-${id}`, expectedVersion: 1 }
				);
				return [{ stream, version }];
			})
		);
	return {
		placed,
		TaskRecord,
		ada,
		bo,
		gil,
		pia,
		here,
		Tasks,
		Courses,
		listed,
		tasks,
		courses,
		createTasks,
		createCourses
	};
});
