import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as KeyValueStore from 'effect/persistence/KeyValueStore';
import * as Schema from 'effect/Schema';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { expect, test } from 'vitest';
import * as Admin from '#repo/core';
import { PanelSource } from '#repo/core/internal';
import { fieldTypes } from '#repo/fields';
import { pagesOf, queriesOf } from '#repo/ui';
import { holds, MayOpenRooms } from '../acting.ts';
import { personWith } from '../ChoosePerson.ts';
import { Records } from '../records.ts';
import { visit } from '../testing/app.ts';
import { linesSaved, savedFiles } from '../testing/saved.ts';
import { sourceOf } from '../testing/street.ts';

const right = MayOpenRooms;

const Shelf = Schema.Struct({ id: Schema.String, name: Schema.String });
class ShelfRecord extends Records.Aggregate('Shelf', {
	schema: Shelf,
	right
}) {}
const Loan = Schema.Struct({
	id: Schema.String,
	shelfId: Schema.String.pipe(Admin.refersTo(() => ShelfRecord.schema)),
	due: Schema.Int.annotate({ admin: { kind: 'dateTime' } })
});
class LoanRecord extends Records.Aggregate('Loan', {
	schema: Loan,
	right
}) {}
class Loans extends Records.Resource('Loans', {
	from: LoanRecord,
	right,
	title: 'id',
	filters: ['due']
}) {}
class Upstairs extends Records.Lens('Upstairs', { from: ShelfRecord, where: () => ({}) }) {}
class Shelves extends Records.Resource('Shelves', {
	from: ShelfRecord,
	right,
	title: 'name',
	lenses: [Upstairs],
	exports: right
}) {}
class Due extends Admin.Metric('Due', { of: Loans, title: 'Loans due', period: 'due' }) {}
class All extends Admin.Metric('All', { of: Loans, title: 'All loans' }) {}
class Store extends Domain.Model('Store', Records.all(Shelves, Loans)) {}
class StoreApi extends Domain.Api('StoreApi', { model: Store }) {}
class ShelfAdmin extends Admin.Panel('ShelfAdmin', {
	serves: StoreApi,
	resources: [Shelves, Loans],
	cards: [{ inRowsOf: Shelves, through: 'shelfId', metrics: [Due, All] }]
}) {}

const absent = { _tag: 'Absent' } as const;
const onRow = { Edit: absent, Archive: absent, Restore: absent };
const available = Effect.succeed({ Create: absent });
const each = [{ id: 'oak', now: 2, steps: [0, 0, 0, 0, 0, 1, 1] }];
const views = pagesOf(ShelfAdmin, {
	title: 'Shelves',
	fieldTypes,
	sources: Layer.mergeAll(
		Layer.succeed(PanelSource, {
			exported: () =>
				Effect.succeed({
					rows: [{ record: { id: 'oak', name: 'Oak' }, labels: {}, place: null }],
					next: null
				})
		}),
		Layer.succeed(queriesOf(Shelves).Source, {
			...sourceOf('Shelves', [{ id: 'oak', name: 'Oak' }], [], onRow),
			available
		}),
		Layer.succeed(queriesOf(Loans).Source, {
			...sourceOf('Loans', [{ id: 'l-1', shelfId: 'oak', due: 0 }], [], onRow),
			available,
			tally: ({ each: asked }) =>
				Effect.succeed({
					count: 2,
					before: null,
					parts: [],
					each: asked?.by ? each : [{ id: 'oak', now: 31, steps: [] }]
				})
		})
	),
	person: personWith,
	holds,
	account: ({ name }) => ({ name, detail: '' })
});

const COLUMN = 'Loans due, last 7 days';

test('a lens has the seven days and the number of a metric in its rows, until a person hides them there', () =>
	Effect.runPromise(
		Effect.scoped(
			Effect.gen(function* () {
				const store = yield* Effect.provide(KeyValueStore.KeyValueStore, KeyValueStore.layerMemory);
				yield* store.set('1/columns.Shelves', '{"card Due":false}');
				const tableAt = Effect.fn(function* (url: string) {
					const session = yield* visit('', { url, person: '1', views, store });
					yield* session.answered;
					return {
						headers: session.root.all(HtmlLocator.role('columnheader')).map(Locator.textOf),
						rows: session.rows().join()
					};
				});
				const lens = yield* tableAt('/upstairs');
				expect(lens.headers).toContain(COLUMN);
				expect(lens.rows).toContain('2 loans in 7 days');
				expect(lens.headers).toContain('All loans');
				expect(lens.rows).toContain('31');
				expect((yield* tableAt('/shelves')).headers).not.toContain(COLUMN);
				yield* store.set('1/columns.Upstairs', '{"card Due":false}');
				const hidden = yield* tableAt('/upstairs');
				expect(hidden.headers).not.toContain(COLUMN);
				expect(hidden.rows).toContain('Oak');
			})
		)
	));

const saved = savedFiles();
test('the export of a lens has the number of a metric and leaves the seven days out', () =>
	Effect.runPromise(
		Effect.scoped(
			Effect.gen(function* () {
				const session = yield* visit('', { url: '/upstairs', person: '1', views });
				yield* session.answered;
				yield* session.expect(HtmlLocator.role('columnheader', { name: COLUMN })).toExist();
				yield* session.click(HtmlLocator.role('button', { name: /^Export/ }));
				yield* session.until(
					Effect.repeat(session.wait('1 second'), { until: () => saved.length > 0 }).pipe(
						Effect.asVoid,
						Effect.orDie
					)
				);
				expect(yield* linesSaved(saved)).toEqual([
					['Name', 'All loans'],
					['Oak', '31']
				]);
			})
		)
	));
