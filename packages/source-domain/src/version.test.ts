import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Predicate from 'effect/Predicate';
import * as Schedule from 'effect/Schedule';
import * as Schema from 'effect/Schema';
import { expect, test } from 'vitest';
import { RecordStore } from './store.ts';
import { startPostgres } from './testing/postgres.ts';
import { Asker, carry, guardsLive, MayBorrow, Records, SignedIn } from './testing/workshop.ts';

const Made = Schema.Struct({ id: Schema.String, name: Schema.String });
const Counted = Schema.Struct({ ...Made.fields, stock: Schema.Int });

class PartMade extends Domain.Event('PartMade', {
	made: Made,
	by: Schema.Struct({ id: Schema.String, name: Schema.String })
}) {}
class MakePart extends Domain.Command('MakePart', {
	middleware: [SignedIn, MayBorrow],
	input: Made.fields,
	events: [PartMade]
}) {}
class PartLog extends Domain.Aggregate('Part', {
	id: Schema.String,
	state: Schema.NullOr(Made),
	initial: null,
	commands: [MakePart],
	keyOf: ({ id }) => id,
	decide: {
		MakePart: Effect.fn(function* (_, { id, name }) {
			const { id: by, name: called } = yield* Asker;
			return [new PartMade({ made: { id, name }, by: { id: by, name: called } })];
		})
	},
	evolve: { PartMade: (_, { made }) => made }
}) {}

const depotWith = (
	schema: typeof Made,
	record: (event: PartMade) => typeof Made.Type,
	version?: number
) => {
	class Parts extends Records.Resource('Parts', {
		from: Records.ByHand({ schema, aggregate: PartLog, record }),
		right: MayBorrow,
		title: 'name',
		...(version !== undefined && { version })
	}) {}
	const resources = Records.all(Parts);
	class Depot extends Domain.Model('Depot', resources) {}
	class DepotApi extends Domain.Api('DepotApi', { model: Depot }) {}
	return {
		DepotApi,
		live: resources.guards.pipe(
			Layer.provideMerge(Depot.layer(resources.layer)),
			Layer.provideMerge(guardsLive)
		)
	};
};

const page = {
	search: '',
	filters: {},
	sort: { by: 'id', descending: false },
	take: 25,
	after: null
} as const;

test(
	'a server with a higher version fills a new table from the events and leaves the old one',
	() =>
		Effect.gen(function* () {
			const { store } = yield* Effect.flatMap(startPostgres, (server) => server.emptyDatabase);
			const stored = Layer.succeedContext(yield* Layer.build(store));
			const host = Layer.succeedContext(yield* Layer.build(Domain.InMemory));
			const open = Effect.fn(function* ({ DepotApi, live }: ReturnType<typeof depotWith>) {
				const context = yield* Layer.build(live.pipe(Layer.provide([host, stored])));
				const { MakePart, PartDetails, PartPage } = yield* DepotApi.clientInProcess.pipe(
					Effect.provide(carry('ada')),
					Effect.provideContext(context)
				);
				const schedule = Schedule.spaced('20 millis');
				const recordsOnceThereAre = (count: number) =>
					PartPage(page).pipe(
						Effect.repeat({ until: ({ entries }) => entries.length === count, schedule }),
						Effect.map(({ entries }) => entries.map(({ record }) => record))
					);
				const readOnceThere = (id: string) =>
					PartDetails({ id }).pipe(Effect.repeat({ until: Predicate.isNotNull, schedule }));
				return { make: MakePart, readOnceThere, recordsOnceThereAre };
			});

			yield* Effect.gen(function* () {
				const { make, recordsOnceThereAre } = yield* open(depotWith(Made, ({ made }) => made));
				yield* make({ id: 'axle', name: 'Axle' });
				yield* make({ id: 'bolt', name: 'Bolt' });
				yield* recordsOnceThereAre(2);
			}).pipe(Effect.scoped);

			yield* Effect.gen(function* () {
				const { make, readOnceThere, recordsOnceThereAre } = yield* open(
					depotWith(Counted, ({ made }) => ({ ...made, stock: 3 }), 1)
				);
				expect(yield* recordsOnceThereAre(2)).toMatchObject([
					{ id: 'axle', stock: 3 },
					{ id: 'bolt', stock: 3 }
				]);
				expect((yield* readOnceThere('axle'))?.record).toMatchObject({ stock: 3 });
				yield* make({ id: 'cog', name: 'Cog' });
				yield* recordsOnceThereAre(3);
			}).pipe(Effect.scoped);

			const old = yield* Effect.provide(
				Effect.flatMap(RecordStore, ({ table }) =>
					table({ name: 'Parts', schema: Made, search: [], filters: [], sorts: ['id'] })
				),
				stored
			);
			const left = yield* old.all({ where: {} });
			expect(left.map(({ id }) => id).toSorted()).toEqual(['axle', 'bolt']);
		}).pipe(Effect.scoped, Effect.runPromise),
	60_000
);
