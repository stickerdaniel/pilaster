import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Schema from 'effect/Schema';
import { HtmlLocator } from 'effect/ui/html/testing';
import { expect, test, vi } from 'vitest';
import * as Admin from '#repo/core';
import { fieldTypes } from '#repo/fields';
import { connect, RecordStore } from '#repo/source-domain';
import { Caller, pagesOf, queriesOf } from '#repo/ui';
import { carry, holds, MayOpenRooms } from './acting.ts';
import { GuardsLive, Sessions } from './acting-live.ts';
import { personWith } from './ChoosePerson.ts';
import { Records } from './records.ts';
import { Tables } from './tables.ts';
import { button, visit } from './testing/app.ts';

vi.setConfig({ testTimeout: 60_000 });

const Task = Schema.Struct({
	id: Schema.String,
	title: Schema.String,
	done: Schema.Boolean,
	note: Schema.String
});

class TaskRecord extends Records.Aggregate('Task', {
	schema: Task,
	right: MayOpenRooms,
	access: { note: ({ values }) => (values.done ? 'readOnly' : 'open') }
}) {}

class Tasks extends Records.Resource('Repairs', {
	from: TaskRecord,
	right: MayOpenRooms,
	title: 'title'
}) {}

class Board extends Domain.Model('Board', {
	aggregates: [TaskRecord],
	views: Tasks.views,
	projections: [Tasks.projection],
	queries: Tasks.queries
}) {}
class BoardApi extends Domain.Api('BoardApi', { model: Board }) {}
class BoardAdmin extends Admin.Panel('BoardAdmin', { serves: BoardApi, resources: [Tasks] }) {}

const board = connect(BoardApi);

const server = Board.layer(Tasks.layer).pipe(
	Layer.provide(Domain.InMemory),
	Layer.provideMerge(GuardsLive),
	Layer.provideMerge(Layer.mergeAll(Tables.layer, Sessions.layer, RecordStore.layerMemory))
);

const note = HtmlLocator.label('Note');
const openNote = HtmlLocator.label('Note (optional)');
const done = HtmlLocator.role('checkbox', { name: 'Done' });

test('an edit opens a field only when the stored and the typed values both do', () =>
	Effect.gen(function* () {
		const services = yield* Layer.build(server);
		const { persons } = yield* Effect.provide(Tables, services);
		persons.set('1', { id: '1', name: 'Arlo Ashdown', role: 'office', teamIds: [] });
		const inProcess = BoardApi.layerClientInProcess.pipe(
			Layer.provide(Layer.succeedContext(services))
		);
		const client = yield* Effect.provide(
			BoardApi.clientInProcess,
			Layer.merge(Layer.succeedContext(services), carry(Effect.succeed('1:script')))
		);
		yield* client.CreateTask({ id: 'paint', title: 'Paint', done: false, note: 'White' });
		const stored = yield* client.UpdateTask({ id: 'paint', revision: 1, changes: { done: true } });
		yield* client.TaskDetails({ id: 'paint' }, { atLeast: stored });

		const views = pagesOf(BoardAdmin, {
			title: 'Board',
			fieldTypes,
			sources: Layer.effect(queriesOf(Tasks).Source, board.source(Tasks)).pipe(
				Layer.provide(board.layer),
				Layer.provide(
					Layer.unwrap(
						Effect.map(Caller, ({ token }) => inProcess.pipe(Layer.provide(carry(token))))
					)
				)
			),
			person: personWith,
			holds,
			account: ({ name }) => ({ name, detail: '' })
		});
		const session = yield* visit('', { url: '/repairs/paint', views });
		const edit = Effect.andThen(session.click(button('Edit')), session.answered);
		const save = Effect.andThen(session.click(button('Save')), session.answered);
		yield* session.answered;
		yield* edit;
		yield* session.expect(note).toHaveAttribute('readonly', '');
		yield* session.click(done);
		yield* session.expect(note).toHaveAttribute('readonly', '');
		const both = { id: 'paint', revision: 2, changes: { done: false, note: 'Blue' } };
		expect(yield* Effect.flip(client.UpdateTask(both))).toMatchObject({
			_tag: 'FieldClosed',
			field: 'note'
		});
		yield* save;
		yield* edit;
		yield* session.expect(openNote).toHaveAttribute('readonly', false);
		yield* session.click(done);
		yield* session.expect(note).toHaveAttribute('readonly', '');
		yield* session.click(done);
		yield* session.type(openNote, 'Blue');
		yield* save;
		const found = yield* client.TaskDetails({ id: 'paint' });
		expect(found?.record).toMatchObject({ done: false, note: 'Blue' });
	}).pipe(Effect.scoped, Effect.runPromise));
