import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Layer from 'effect/Layer';
import * as Scope from 'effect/Scope';
import * as Tracer from 'effect/Tracer';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { RecordStore } from './store.ts';
import { startPostgres } from './testing/postgres.ts';
import { openReports, type OpenReports } from './testing/reports.ts';

const scope = Scope.makeUnsafe();
let postgres: Effect.Success<typeof startPostgres>;
beforeAll(async () => {
	postgres = await Effect.runPromise(Effect.provideService(startPostgres, Scope.Scope, scope));
}, 120_000);
afterAll(() => Effect.runPromise(Scope.close(scope, Exit.void)));

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

type Client = OpenReports['ada'];

const pulseOf = (client: Client) => client.PilasterPulse({ desk: null, waiting: true });
const waitingFor = (client: Client) =>
	Effect.map(pulseOf(client), ({ waiting = [] }) =>
		Object.fromEntries(waiting.map(({ resource, lens, count }) => [lens ?? resource, count]))
	);
const some = (count: number, stock: number) =>
	Array.from({ length: count }, (_, index) => ({ id: `${stock}-${index}`, stock }));

const watchStatements = () => {
	const spans: Tracer.NativeSpan[] = [];
	const tracer = Tracer.make({
		span: (options) => {
			const span = new Tracer.NativeSpan(options);
			spans.push(span);
			return span;
		}
	});
	return {
		layer: Layer.succeed(Tracer.Tracer, tracer),
		readingOf: (table: string) =>
			spans
				.splice(0)
				.map(({ attributes }) => String(attributes.get('db.query.text')))
				.filter((text) => text.includes(`"${table}"`))
	};
};

describe.each([
	['memory', Effect.succeed(RecordStore.layerMemory)],
	['Postgres', Effect.suspend(() => Effect.map(postgres.emptyDatabase, ({ store }) => store))]
] as const)('the numbers in %s', (_, base) => {
	const open = Effect.flatMap(base as Effect.Effect<Layer.Layer<RecordStore, unknown>>, (store) =>
		openReports({ store })
	);

	test('count the records that wait in a list and in a lens', () =>
		run(
			Effect.gen(function* () {
				const reports = yield* open;
				expect(yield* waitingFor(reports.ada)).toEqual({ Products: 0, Low: 0, Costly: 0 });
				yield* reports.stock([
					{ id: 'out', stock: 0 },
					{ id: 'low', stock: 4 },
					{ id: 'full', stock: 90, cost: 900 }
				]);
				expect(yield* waitingFor(reports.ada)).toEqual({ Products: 1, Low: 2, Costly: 1 });
				yield* reports.ada.ArchiveProduct({ id: 'out' });
				expect(
					yield* reports.settled(waitingFor(reports.ada), ({ Products }) => Products === 0)
				).toEqual({ Products: 0, Low: 1, Costly: 1 });
			})
		));

	test('count for each person the records that this person sees', () =>
		run(
			Effect.gen(function* () {
				const reports = yield* open;
				yield* reports.stock([
					{ id: 'mug', stock: 0 },
					{ id: 'vault', stock: 0, secret: true }
				]);
				const cy = yield* reports.as('cy');
				expect(yield* waitingFor(reports.ada)).toMatchObject({ Products: 2, Low: 2 });
				expect(yield* waitingFor(cy)).toMatchObject({ Products: 1, Low: 1 });
			})
		));

	test('leave a lens out that asks for a field the person may not see', () =>
		run(
			Effect.gen(function* () {
				const reports = yield* open;
				yield* reports.stock([{ id: 'ring', cost: 900, stock: 7 }]);
				const answer = yield* pulseOf(yield* reports.as('cy'));
				expect(answer.waiting?.map(({ lens }) => lens)).toEqual([undefined, 'Low']);
				expect(JSON.stringify(answer)).not.toContain('Costly');
			})
		));

	test.each(['MayList', 'MayOpen'])('end with the right %s, name and number', (right) =>
		run(
			Effect.gen(function* () {
				const reports = yield* open;
				yield* reports.stock([{ id: 'mug', stock: 0 }]);
				const bo = yield* reports.as('bo');
				expect(yield* waitingFor(bo)).toEqual({ Products: 1, Low: 1, Costly: 0 });
				reports.change('bo', { lacks: [right] });
				const answer = yield* pulseOf(bo);
				expect(answer.waiting).toEqual([]);
				expect(JSON.stringify(answer)).not.toMatch(/Products|Low|Costly/);
				reports.change('bo', { lacks: [] });
				expect(yield* waitingFor(bo)).toEqual({ Products: 1, Low: 1, Costly: 0 });
			})
		)
	);

	test('stop at 1,000', () =>
		run(
			Effect.gen(function* () {
				const reports = yield* open;
				yield* reports.stock([...some(1004, 0), ...some(3, 2)]);
				expect(yield* waitingFor(reports.ada)).toEqual({ Products: 1000, Low: 1000, Costly: 0 });
			})
		));

	test('are absent from an answer that nobody asked for them', () =>
		run(
			Effect.gen(function* () {
				const { ada } = yield* open;
				expect(yield* ada.PilasterPulse({ desk: null })).not.toHaveProperty('waiting');
			})
		));
});

test('one statement reads all numbers from Postgres', () =>
	run(
		Effect.gen(function* () {
			const { store } = yield* postgres.emptyDatabase;
			const { layer, readingOf } = watchStatements();
			const reports = yield* openReports({ store: Layer.merge(store, layer) });
			yield* reports.stock([{ id: 'mug', stock: 0 }]);
			yield* waitingFor(reports.ada);
			expect(readingOf('Products')).not.toEqual([]);
			yield* reports.ada.PilasterPulse({ desk: null });
			expect(readingOf('Products')).toEqual([]);
			expect(yield* waitingFor(reports.ada)).toEqual({ Products: 1, Low: 1, Costly: 0 });
			expect(readingOf('Products')).toHaveLength(1);
		})
	));

test('a database that does not count leaves the numbers out, and the rest arrives', () =>
	run(
		Effect.gen(function* () {
			const store = Layer.effect(
				RecordStore,
				Effect.map(RecordStore, (rows) =>
					RecordStore.of({ ...rows, counts: () => Effect.die('the table is gone') })
				)
			).pipe(Layer.provide(RecordStore.layerMemory));
			const { ada } = yield* openReports({ store });
			expect(yield* pulseOf(ada)).toMatchObject({ runs: [], notices: { unread: 0 } });
			expect(yield* pulseOf(ada)).not.toHaveProperty('waiting');
		})
	));
