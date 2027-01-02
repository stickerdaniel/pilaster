import * as Domain from '@alchemy.run/domain';
import { toToolkit } from '@alchemy.run/domain/Ai';
import type * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as FetchHttpClient from 'effect/http/FetchHttpClient';
import * as HttpEffect from 'effect/http/HttpEffect';
import * as HttpRouter from 'effect/http/HttpRouter';
import * as Layer from 'effect/Layer';
import * as References from 'effect/References';
import * as Schedule from 'effect/Schedule';
import * as Schema from 'effect/Schema';
import * as Scope from 'effect/Scope';
import * as Stream from 'effect/Stream';
import { expect, test } from 'vitest';
import * as Admin from '#repo/core/internal';
import {
	FieldClosed,
	RecordArchived,
	RecordMissing,
	RecordStore,
	RecordTaken,
	RecordUnfit,
	ReferenceRefused,
	snapshotOf
} from './index.ts';
import { carry, guardsLive, MayBorrow, Records, SignedIn } from './testing/workshop.ts';

const Locker = Schema.Struct({ id: Schema.String, name: Schema.String });
class LockerRecord extends Records.Aggregate('Locker', { schema: Locker, right: MayBorrow }) {}
class Lockers extends Records.Resource('Lockers', {
	from: LockerRecord,
	right: MayBorrow,
	title: 'name'
}) {}

const Student = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	email: Schema.String,
	lockerId: Schema.NullOr(Schema.String.pipe(Admin.refersTo(() => LockerRecord.schema)))
});
class StudentMoved extends Domain.Event('StudentMoved', snapshotOf(Student)) {}
class MoveStudent extends Domain.Command('MoveStudent', {
	middleware: [SignedIn, MayBorrow],
	input: { id: Schema.String, email: Schema.String },
	events: [StudentMoved],
	rejects: [RecordMissing, RecordArchived, RecordUnfit, FieldClosed, ReferenceRefused, RecordTaken]
}) {}
class StudentRecord extends Records.Aggregate('Student', {
	schema: Student,
	right: MayBorrow,
	unique: ['email'],
	ordered: true,
	offers: {
		lockerId: {
			has: { taken: { through: 'lockerId' } },
			where: () => ({ taken: false })
		}
	},
	commands: [MoveStudent],
	decide: { MoveStudent: (_, { email }) => ({ email }) }
}) {}
class Students extends Records.Resource('Students', {
	from: StudentRecord,
	right: MayBorrow,
	title: 'name',
	imports: { right: MayBorrow, by: 'email' },
	actions: [
		Admin.Action('Move', {
			command: MoveStudent,
			right: MayBorrow,
			title: 'Move',
			on: StudentRecord.schema,
			given: { id: 'id' },
			many: true
		})
	]
}) {}
const resources = Records.all(Lockers, Students);
class School extends Domain.Model('School', resources) {}
class SchoolApi extends Domain.Api('SchoolApi', { model: School }) {}

const SchoolLive = resources.guards.pipe(
	Layer.provideMerge(School.layer(resources.layer)),
	Layer.provide([Domain.InMemory, RecordStore.layerMemory]),
	Layer.provideMerge(guardsLive)
);
const Api = Layer.unwrap(
	Effect.map(SchoolApi, ({ fetch }) => HttpRouter.add('*', '/api/*', fetch))
);

const openSchool = Effect.gen(function* () {
	const scope = yield* Scope.Scope;
	const school = yield* Layer.build(SchoolLive).pipe(
		Effect.provideService(References.MinimumLogLevel, 'Warn')
	);
	const app = yield* HttpRouter.toHttpEffect(
		Api.pipe(Layer.provide(Layer.succeedContext(school)))
	).pipe(Scope.provide(scope));
	const answer = HttpEffect.toWebHandler(app as never);
	const client = yield* SchoolApi.clientHttp('http://school.test/api').pipe(
		Effect.provide(
			Layer.mergeAll(
				carry('ada'),
				FetchHttpClient.layer.pipe(
					Layer.provide(
						Layer.succeed(FetchHttpClient.Fetch, ((url: URL, init: RequestInit) =>
							answer(new Request(url, init))) as typeof fetch)
					)
				)
			)
		)
	);
	const seen = (made: { readonly commits: readonly object[] }) =>
		client.StudentCount({ search: '', filters: {} }, { atLeast: made.commits as never });
	for (const id of ['left', 'right']) yield* client.CreateLocker({ id, name: id });
	for (const [id, lockerId] of [
		['mia', 'left'],
		['noa', null]
	] as const)
		yield* seen(
			yield* client.CreateStudent({ id, name: id, email: `${id}@school.test`, lockerId })
		);
	return { client, school };
});

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));
const row = (own: string, values: object) => ({
	line: 2,
	id: null,
	own,
	values: { name: own, lockerId: null, ...values } as never,
	names: {},
	unread: []
});
const ended = (client: Effect.Success<typeof openSchool>['client'], id: string) =>
	client.PilasterRunAnswer({ id }).pipe(
		Effect.repeat({
			until: ({ stands }) => stands._tag === 'Ended',
			schedule: Schedule.spaced('10 millis')
		}),
		Effect.timeout('20 seconds')
	);

test('the check of an import takes a new value and refuses one that another record has', () =>
	run(
		Effect.gen(function* () {
			const { client } = yield* openSchool;
			const checked = yield* client.PilasterImportCheck({
				of: 'Students',
				rows: [
					row('new', { email: 'new@school.test', lockerId: 'right' }),
					row('full', { email: 'full@school.test', lockerId: 'left' })
				]
			});
			expect(checked.map(({ reason }) => reason)).toEqual([null, expect.stringMatching(/./)]);
			expect(checked[1]?.reason).not.toContain('could not read');
		})
	));

test('an import brings its rows in', () =>
	run(
		Effect.gen(function* () {
			const { client } = yield* openSchool;
			yield* client.StudentImport({
				id: 'import-a',
				file: 'a.csv',
				columns: ['Name'],
				rows: 1,
				parts: 1,
				existing: 'change'
			});
			yield* client.PilasterImportRows({
				id: 'import-a',
				part: 0,
				rows: [
					{
						line: 2,
						id: 'new',
						revision: null,
						met: [],
						values: { name: 'New', email: 'new@school.test', lockerId: 'right' } as never,
						cells: [],
						reason: null
					}
				]
			});
			expect(yield* ended(client, 'import-a')).toMatchObject({ done: 1, leftOut: [] });
		})
	));

test('a save, a place and a run over many ask the other records', () =>
	run(
		Effect.gen(function* () {
			const { client } = yield* openSchool;
			const twin = { id: 'two', name: 'Two', email: 'mia@school.test', lockerId: null };
			expect(yield* Effect.flip(client.CreateStudent(twin))).toMatchObject({ _tag: 'RecordTaken' });
			const full = { ...twin, email: 'two@school.test', lockerId: 'left' };
			expect(yield* Effect.flip(client.CreateStudent(full))).toMatchObject({
				_tag: 'ReferenceRefused'
			});
			yield* client.ReorderStudent({ id: 'noa', after: null, before: 'mia' });
			yield* client.MoveStudentOnMany({
				id: 'many',
				chosen: { ids: ['noa'] },
				email: 'mia@school.test'
			});
			expect(yield* ended(client, 'many')).toMatchObject({ done: 0, leftOut: [{}] });
		})
	));

test('a script brings a row and leaves out one whose value another record has', () =>
	run(
		Effect.gen(function* () {
			const { school } = yield* openSchool;
			const old = { name: 'Old', lockerId: null, createdAt: 1, listPlace: 0 };
			const { brought, left } = yield* StudentRecord.bring(
				[
					{ ...old, id: 'old', email: 'old@school.test' },
					{ ...old, id: 'twin', email: 'mia@school.test' }
				],
				{ commandId: 'move' }
			).pipe(Effect.provideContext(school));
			expect({ brought, left: left.map(({ id }) => id) }).toEqual({ brought: 1, left: ['twin'] });
		})
	));

test('the tools of an agent save and check a file as its person does', () =>
	run(
		Effect.gen(function* () {
			const { school } = yield* openSchool;
			const { toolkit, layer } = toToolkit(SchoolApi, {
				expose: ['CreateStudent', 'PilasterImportCheck'],
				headers: Effect.succeed({ person: 'ada' })
			});
			const tools = yield* Layer.build(layer.pipe(Layer.provide(Layer.succeedContext(school))));
			const call = (name: string, input: object) =>
				Effect.gen(function* () {
					const { handle } = yield* toolkit;
					const answers = yield* handle(name as never, { input } as never);
					return JSON.stringify(yield* Stream.runCollect(answers));
				}).pipe(Effect.provideContext(tools as Context.Context<never>));
			expect(
				yield* call('SchoolApi_CreateStudent_send', {
					id: 'two',
					name: 'Two',
					email: 'mia@school.test',
					lockerId: null
				})
			).toContain('RecordTaken');
			const checked = yield* call('SchoolApi_PilasterImportCheck_ask', {
				of: 'Students',
				rows: [row('new', { email: 'new@school.test', lockerId: 'right' })]
			});
			expect(checked).not.toContain('could not read');
			expect(checked).toContain('"reason":null');
		})
	));
