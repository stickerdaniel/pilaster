import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import * as References from 'effect/References';
import * as Schedule from 'effect/Schedule';
import * as Schema from 'effect/Schema';
import type * as Scope from 'effect/Scope';
import { WorkflowEngine } from 'effect/workflow';
import { expect, expectTypeOf, test } from 'vitest';
import * as Admin from '#repo/core/internal';
import { refusalText } from '#repo/core/internal';
import { RecordMissing, RecordNotArchived, RecordStore, snapshotOf } from './index.ts';
import {
	carry,
	guardsLive,
	Labels,
	MayBorrow,
	openWorkshop,
	type PersonId,
	People,
	Records,
	SignedIn,
	Tools
} from './testing/workshop.ts';
import { openSigns } from './testing/signs.ts';

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

const everything = { search: '', filters: {} } as const;
const archived = { search: '', filters: { archived: [true] } } as const;
const shelf = { id: 'wall', name: 'Wall', locked: false };
const drill = {
	id: 'drill',
	name: 'Drill',
	shelfId: 'wall',
	price: 40,
	supplier: 'Hartwell',
	note: 'sharp',
	secret: false
};

const stocked = Effect.gen(function* () {
	const { as, context } = yield* openWorkshop();
	const [ada, bo, gil, kim] = yield* Effect.all([as('ada'), as('bo'), as('gil'), as('kim')]);
	yield* ada.client.CreateShelf(shelf);
	yield* ada.client.CreateTool(drill);
	const { commits } = yield* ada.client.ArchiveTool({ id: 'drill' });
	yield* ada.client.ToolCount(everything, { atLeast: commits });
	return { ada, bo, gil, kim, as, context };
});

const textOf = (action: Admin.AnyAction | undefined, rejection: { readonly _tag: string }) =>
	action &&
	refusalText(action, rejection, { label: (_, id) => id.toUpperCase().slice(0, 1) + id.slice(1) })
		.text;
const restoreOf = ({ actions }: { readonly actions: readonly Admin.AnyAction[] }) =>
	actions.find(({ restores }) => restores);

test('a restored record is back with every value, a revision more, and the person in its history', () =>
	run(
		Effect.gen(function* () {
			const { ada, bo } = yield* stocked;
			const { commits: atLeast } = yield* bo.client.RestoreTool({ id: 'drill' });
			expect(yield* ada.client.ToolCount(everything, { atLeast })).toBe(1);
			expect(yield* ada.client.ToolCount(archived, { atLeast })).toBe(0);
			yield* ada.client.ToolDetails({ id: 'drill' }, { atLeast });
			const { record, history } = Option.getOrThrow(yield* ada.tools.get('drill'));
			expect(record).toMatchObject({ ...drill, revision: 3, archived: false });
			expect(history.map(({ title, person }) => [title, person])).toEqual([
				['Restored', 'Bo'],
				['Archived', 'Ada'],
				['Created', 'Ada']
			]);
		})
	));

test('a restored record has its texts in every language', () =>
	run(
		Effect.gen(function* () {
			const { ada } = yield* openSigns();
			const texts = {
				title: { en: 'Exit', de: 'Ausgang', fr: 'Sortie' },
				body: { en: '**Keep** clear', de: '**Frei** halten', fr: '' }
			};
			yield* ada.client.CreateSign({ id: 'exit', ...texts });
			yield* ada.client.ArchiveSign({ id: 'exit' });
			const { commits: atLeast } = yield* ada.client.RestoreSign({ id: 'exit' });
			const found = yield* ada.client.SignDetails({ id: 'exit' }, { atLeast });
			expect(found?.record).toMatchObject({ id: 'exit', ...texts, revision: 3, archived: false });
		})
	));

test('a choice offers a record again after it is restored', () =>
	run(
		Effect.gen(function* () {
			const { ada } = yield* stocked;
			const offered = (atLeast: ReadonlyArray<{ stream: string; version: number }>) =>
				Effect.map(
					ada.client.ToolChoices({ field: 'shelfId', search: 'Wall' }, { atLeast }),
					({ entries }) => entries.map(({ id }) => id)
				);
			const { commits: gone } = yield* ada.client.ArchiveShelf({ id: 'wall' });
			expect(yield* offered(gone)).toEqual([]);
			const { commits: back } = yield* ada.client.RestoreShelf({ id: 'wall' });
			expect(yield* offered(back)).toEqual(['wall']);
		})
	));

test('a record stays archived while the record it refers to is archived, and the answer names it', () =>
	run(
		Effect.gen(function* () {
			const { ada, gil } = yield* stocked;
			yield* ada.client.ArchiveShelf({ id: 'wall' });
			const refused = yield* Effect.flip(ada.client.RestoreTool({ id: 'drill' }));
			expect(refused).toMatchObject({
				_tag: 'ReferenceRefused',
				chosen: [{ field: 'shelfId', id: 'wall' }]
			});
			expect(textOf(restoreOf(Tools), refused)).toBe(
				'Shelf: Wall is archived. Restore that one first.'
			);
			expect(yield* ada.client.ToolCount(archived)).toBe(1);

			yield* ada.client.RestoreShelf({ id: 'wall' });
			yield* ada.client.UpdateShelf({ id: 'wall', revision: 3, changes: { locked: true } });
			yield* ada.client.ArchiveShelf({ id: 'wall' });
			const unseen = yield* Effect.flip(gil.client.RestoreTool({ id: 'drill' }));
			expect(JSON.stringify(unseen)).not.toContain('wall');
			expect(textOf(restoreOf(Tools), unseen)).toBe(
				'Shelf: You may not see the archived record named here. Ask somebody who may see it to restore it first.'
			);
			yield* ada.client.RestoreShelf({ id: 'wall' });
			yield* gil.client.RestoreTool({ id: 'drill' });
		})
	));

test('a record that breaks a check of today stays archived, and the answer names the check', () =>
	run(
		Effect.gen(function* () {
			const { ada, as, context } = yield* stocked;
			const labels = yield* Effect.provideContext(Labels.from, context);
			const by = { id: 'ada', name: 'Ada' };
			const loud = { id: 'horn', name: 'Loud', tone: 'calm' };
			yield* labels.import(
				'horn',
				[
					new Labels.from.Created({ record: { ...loud, revision: 1, archived: false }, by }),
					new Labels.from.Archived({ record: { ...loud, revision: 2, archived: true }, by })
				],
				{ commandId: 'earlier' }
			);
			const refused = yield* Effect.flip(ada.client.RestoreLabel({ id: 'horn' }));
			expect(refused).toMatchObject({ _tag: 'RecordUnfit' });
			expect(textOf(restoreOf(Labels), refused)).toBe(
				'Loud is not calm. Nobody can change an archived label, so create a new one.'
			);
			const pia = yield* as('pia');
			const unread = yield* Effect.flip(pia.client.RestoreLabel({ id: 'horn' }));
			expect(unread).toMatchObject({ problems: [{ fields: [], text: null }] });
			expect((yield* labels.get('horn'))?.record).toMatchObject({ archived: true, revision: 2 });
		})
	));

test('of two people who restore at once one gets the answer that it is back', () =>
	run(
		Effect.gen(function* () {
			const { ada, bo } = yield* stocked;
			const both = yield* Effect.all(
				[ada, bo].map(({ client }) => Effect.result(client.RestoreTool({ id: 'drill' }))),
				{ concurrency: 2 }
			);
			const refused = both.flatMap((one) => (one._tag === 'Failure' ? [one.failure] : []));
			expect(refused).toMatchObject([{ _tag: 'RecordNotArchived' }]);
			expect(textOf(restoreOf(Tools), refused[0] ?? { _tag: '' })).toBe(
				'This tool is back already, so there is nothing to restore.'
			);
		})
	));

test('a change from before the archive is saved on the restored record beside what others changed', () =>
	run(
		Effect.gen(function* () {
			const { ada, bo } = yield* stocked;
			yield* bo.client.RestoreTool({ id: 'drill' });
			yield* bo.client.UpdateTool({ id: 'drill', revision: 3, changes: { note: 'blunt' } });
			const late = (changes: object) =>
				ada.client.UpdateTool({ id: 'drill', revision: 1, changes });
			expect(yield* Effect.flip(late({ note: 'new' }))).toMatchObject({
				_tag: 'ChangedMeanwhile',
				record: { note: 'blunt' },
				changes: [{ field: 'note', by: 'Bo', revision: 4 }]
			});
			const { commits: atLeast } = yield* late({ price: 55 });
			yield* ada.client.ToolDetails({ id: 'drill' }, { atLeast });
			const { record } = Option.getOrThrow(yield* ada.tools.get('drill'));
			expect(record).toMatchObject({ ...drill, note: 'blunt', price: 55, revision: 5 });
		})
	));

test('only a person with the right who sees the record restores it', () =>
	run(
		Effect.gen(function* () {
			const { ada, gil, kim } = yield* stocked;
			const send = (client: typeof ada.client, id: string) =>
				Effect.flip(client.RestoreTool({ id }));
			expect(yield* send(kim.client, 'drill')).toMatchObject({ _tag: 'NotAllowed' });
			yield* ada.client.CreateTool({ ...drill, id: 'laser', secret: true });
			yield* ada.client.ArchiveTool({ id: 'laser' });
			expect(yield* send(gil.client, 'laser')).toMatchObject({ _tag: 'RecordMissing' });
			expect(yield* send(gil.client, 'nowhere')).toMatchObject({ _tag: 'RecordMissing' });
		})
	));

test('Restore is open for an archived record and absent for an active one', () =>
	run(
		Effect.gen(function* () {
			const { ada } = yield* stocked;
			const offer = Effect.map(ada.tools.get('drill'), (found) => {
				const { Restore, Archive } = Option.getOrThrow(found).available;
				return [Restore._tag, Archive._tag];
			});
			expect(yield* offer).toEqual(['Open', 'Absent']);
			const { commits: atLeast } = yield* ada.client.RestoreTool({ id: 'drill' });
			yield* ada.client.ToolDetails({ id: 'drill' }, { atLeast });
			expect(yield* offer).toEqual(['Absent', 'Open']);
		})
	));

const Job = Schema.Struct({ id: Schema.String, title: Schema.String });
class JobReopened extends Domain.Event('JobReopened', snapshotOf(Job)) {}
class TitleTaken extends Domain.Rejection('TitleTaken') {}
class ReopenJob extends Domain.Command('ReopenJob', {
	middleware: [SignedIn, MayBorrow],
	input: { id: Schema.String },
	events: [JobReopened],
	rejects: [RecordMissing, RecordNotArchived, TitleTaken]
}) {}
class JobRecord extends Records.Aggregate('Job', {
	schema: Job,
	right: MayBorrow,
	restores: false,
	commands: [ReopenJob],
	decide: {
		ReopenJob: ({ title }) => (title === 'Taken' ? new TitleTaken() : { archived: false })
	}
}) {}
const Reopen = Admin.Action('Reopen', {
	command: ReopenJob,
	right: MayBorrow,
	on: JobRecord.schema,
	title: 'Restore',
	given: { id: 'id' },
	restores: true,
	refusals: { TitleTaken: { text: () => 'Another job has this title.' } }
});
class Jobs extends Records.Resource('Jobs', {
	from: JobRecord,
	right: MayBorrow,
	title: 'title',
	actions: [Reopen]
}) {}
const Rack = Schema.Struct({ id: Schema.String, name: Schema.String });
class RackRecord extends Records.Aggregate('Rack', { schema: Rack, right: MayBorrow }) {}
class Racks extends Records.Resource('Racks', {
	from: RackRecord,
	right: SignedIn,
	title: 'name'
}) {}
const Poster = Schema.Struct({
	id: Schema.String,
	title: Schema.String,
	rackId: Schema.String.pipe(Admin.refersTo(() => RackRecord.schema))
}).check(
	Schema.makeFilter(
		({ title }) => title !== 'Blank' || { path: ['title'], issue: 'A poster needs a title.' }
	)
);
class PosterRecord extends Records.Aggregate('Poster', { schema: Poster, right: MayBorrow }) {}
class Posters extends Records.Resource('Posters', {
	from: PosterRecord,
	right: MayBorrow,
	title: 'title',
	onMany: ['Archive', 'Restore']
}) {}
const resources = Records.all(Jobs, Racks, Posters);
class Office extends Domain.Model('Office', resources) {}
class OfficeApi extends Domain.Api('OfficeApi', { model: Office }) {}

const openOffice = Effect.gen(function* () {
	const context = yield* Layer.build(
		resources.guards.pipe(
			Layer.provideMerge(Office.layer(resources.layer)),
			Layer.provide([Domain.InMemory, WorkflowEngine.layerMemory]),
			Layer.provideMerge(RecordStore.layerMemory),
			Layer.provideMerge(guardsLive),
			Layer.provide(Layer.succeed(Records.People, { now: () => Effect.succeed(People.ada) }))
		)
	).pipe(Effect.provideService(References.MinimumLogLevel, 'Warn'));
	const as = (person: PersonId) =>
		OfficeApi.clientInProcess.pipe(Effect.provide(carry(person)), Effect.provideContext(context));
	return { client: yield* as('ada'), as, context };
});

test('a person who may only read an archived record is not offered Restore', () =>
	run(
		Effect.gen(function* () {
			const { client, as } = yield* openOffice;
			const kim = yield* as('kim');
			yield* client.CreateRack({ id: 'hall', name: 'Hall' });
			const { commits: atLeast } = yield* client.ArchiveRack({ id: 'hall' });
			const offered = (reader: typeof client) =>
				Effect.map(
					reader.RackDetails({ id: 'hall' }, { atLeast }),
					(found) => found?.available.Restore._tag
				);
			expect(yield* offered(client)).toBe('Open');
			expect(yield* offered(kim)).toBe('Absent');
			expect(yield* Effect.flip(kim.RestoreRack({ id: 'hall' }))).toMatchObject({
				_tag: 'NotAllowed'
			});
		})
	));

test('a run restores every archived record, and names the ones that the rules of today refuse', () =>
	run(
		Effect.gen(function* () {
			const { client, context } = yield* openOffice;
			for (const id of ['hall', 'attic']) yield* client.CreateRack({ id, name: id });
			yield* client.ArchiveRack({ id: 'attic' });
			const posters = yield* Effect.provideContext(Posters.from, context);
			const by = { id: 'ada', name: 'Ada' };
			const older = Array.from({ length: 14 }, (_, index) => ({
				id: `poster-${index}`,
				title: index === 12 ? 'Blank' : `Poster ${index}`,
				rackId: index === 13 ? 'attic' : 'hall',
				revision: 2,
				archived: true
			}));
			const receipts = yield* Effect.forEach(older, (record) =>
				posters.import(record.id, [new Posters.from.Archived({ record, by })], {
					commandId: record.id
				})
			);
			const atLeast = receipts.map(({ stream, version }) => ({ stream, version }));
			expect(yield* client.PosterCount(archived, { atLeast })).toBe(14);
			yield* client.RestorePosterOnMany({ id: 'back', chosen: archived });
			const answer = yield* client.PilasterRunAnswer({ id: 'back' }).pipe(
				Effect.repeat({
					until: ({ stands }) => stands._tag === 'Ended',
					schedule: Schedule.spaced('20 millis')
				}),
				Effect.timeout('20 seconds')
			);
			expect(answer).toMatchObject({ action: 'Restore', done: 12 });
			expect(answer.leftOut.map(({ text, records }) => [records[0]?.title, text])).toEqual(
				expect.arrayContaining([
					[
						'Blank',
						'Title: A poster needs a title. Nobody can change an archived poster, so create a new one.'
					],
					['Poster 13', 'Rack: The record named here is archived. Restore that one first.']
				])
			);
			expect(yield* client.PosterCount(everything)).toBe(12);
			const found = yield* client.PosterDetails({ id: 'poster-0' });
			expect(found?.history.map(({ title }) => title)).toEqual(['Restored', 'Archived']);
		})
	));

test('a project with a rule of its own takes the place of the generated way back', () =>
	run(
		Effect.gen(function* () {
			const { client } = yield* openOffice;
			expectTypeOf(client).not.toHaveProperty('RestoreJob');
			expectTypeOf(JobRecord).not.toHaveProperty('Restore');
			expect(Object.keys(client)).not.toContain('RestoreJob');
			expect(Object.keys(client)).toContain('ReopenJob');
			for (const title of ['Taken', 'Free']) {
				yield* client.CreateJob({ id: title, title });
				const { commits } = yield* client.ArchiveJob({ id: title });
				yield* client.JobDetails({ id: title }, { atLeast: commits });
			}
			expect(yield* Effect.flip(client.ReopenJob({ id: 'Taken' }))).toMatchObject({
				_tag: 'TitleTaken'
			});
			const offer = (atLeast: ReadonlyArray<{ stream: string; version: number }>) =>
				Effect.map(
					client.JobDetails({ id: 'Free' }, { atLeast }),
					(found) => found?.available.Reopen._tag
				);
			expect(yield* offer([])).toBe('Open');
			const { commits } = yield* client.ReopenJob({ id: 'Free' });
			expect(yield* offer(commits)).toBe('Absent');
			const again = yield* Effect.flip(client.ReopenJob({ id: 'Free' }));
			expect(textOf(Jobs.actions[0], again)).toBe(
				'This job is back already, so there is nothing to restore.'
			);
		})
	));

test('a declaration with two ways back, or none that can work, stops with its reason', () => {
	const given = { id: 'id' } as const;
	class Kept extends Records.Aggregate('Kept', { schema: Job, right: MayBorrow }) {}
	const again = Admin.Action('Again', {
		command: ReopenJob,
		right: MayBorrow,
		on: Kept.schema,
		title: 'Restore',
		given,
		restores: true
	});
	expect(() =>
		Records.Resource('Kepts', { from: Kept, right: MayBorrow, title: 'title', actions: [again] })
	).toThrow(
		'Kepts would restore a record with Again and with RestoreKept. Set restores: false on the aggregate'
	);
	const reopens = { command: ReopenJob, right: MayBorrow, title: 'Restore', given, restores: true };
	expect(() => Admin.Action('Nowhere', { ...reopens, on: Job })).toThrow(
		'Nowhere restores a record, so name the schema of a record that can be archived with on'
	);
	expect(() => Admin.Action('Both', { ...reopens, on: JobRecord.schema, archives: true })).toThrow(
		'Both restores a record, so leave archives out'
	);
	class RestoreKept extends Domain.Command('RestoreKept', {
		middleware: [SignedIn, MayBorrow],
		input: { id: Schema.String },
		events: [JobReopened],
		rejects: [RecordMissing]
	}) {}
	expect(() =>
		Records.Aggregate('Kept', {
			schema: Job,
			right: MayBorrow,
			// @ts-expect-error The aggregate makes RestoreKept itself
			commands: [RestoreKept],
			decide: { RestoreKept: () => ({ archived: false }) }
		})
	).toThrow('The aggregate makes RestoreKept itself, so give yours another name');
});
