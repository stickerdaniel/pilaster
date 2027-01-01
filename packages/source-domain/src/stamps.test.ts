import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as References from 'effect/References';
import * as Schedule from 'effect/Schedule';
import * as Schema from 'effect/Schema';
import type * as Scope from 'effect/Scope';
import { expect, test } from 'vitest';
import { RecordMissing, RecordStore, snapshotOf } from './index.ts';
import { layerPostgres } from './postgres.ts';
import { oneProcessWith } from './testing/one-process.ts';
import { startPostgres } from './testing/postgres.ts';
import { receiptsOf } from './testing/receipts.ts';
import {
	carry,
	guardsLive,
	MayBorrow,
	MaySeeShelves,
	Records,
	SignedIn,
	type PersonId
} from './testing/workshop.ts';

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

const Poster = Schema.Struct({ id: Schema.String, title: Schema.String });
class PosterStained extends Domain.Event('PosterStained', snapshotOf(Poster)) {}
class StainPoster extends Domain.Command('StainPoster', {
	middleware: [SignedIn, MayBorrow],
	input: { id: Schema.String },
	events: [PosterStained],
	rejects: [RecordMissing]
}) {}
class PosterRecord extends Records.Aggregate('Poster', {
	schema: Poster,
	right: MayBorrow,
	commands: [StainPoster],
	decide: { StainPoster: ({ title }) => ({ title: `${title} (stained)` }) }
}) {}

const right = { list: MayBorrow, record: MaySeeShelves };
class Posters extends Records.Resource('Posters', {
	from: PosterRecord,
	right,
	title: 'title',
	search: ['title', 'archivedBy'],
	filters: ['archivedBy'],
	sorts: ['title', 'archivedAt', 'archivedBy'],
	version: 1
}) {}
const resources = Records.all(Posters);
class Hall extends Domain.Model('Hall', resources) {}
class HallApi extends Domain.Api('HallApi', { model: Hall }) {}
const live = resources.guards.pipe(
	Layer.provideMerge(Hall.layer(resources.layer)),
	Layer.provideMerge(guardsLive)
);

const Before = Schema.Struct({
	...Poster.fields,
	revision: Schema.Int,
	archived: Schema.Boolean.annotate({ admin: { as: 'archived' } })
});
class FormerPosters extends Records.Resource('Posters', {
	from: Records.ByHand({
		schema: Before,
		aggregate: PosterRecord,
		record: ({ record }) => record
	}),
	right,
	title: 'title'
}) {}
const former = Records.all(FormerPosters);
class FormerHall extends Domain.Model('Hall', {
	...former,
	decisions: [...former.decisions, ...PosterRecord.decisions]
}) {}
class FormerHallApi extends Domain.Api('HallApi', { model: FormerHall }) {}
const formerLive = former.guards.pipe(
	Layer.provideMerge(FormerHall.layer(former.layer)),
	Layer.provideMerge(guardsLive)
);

const openHall = Effect.fn(function* (
	base: Layer.Layer<RecordStore | Layer.Success<typeof Domain.InMemory>> = Layer.merge(
		RecordStore.layerMemory,
		Domain.InMemory
	)
) {
	const context = yield* Layer.build(live.pipe(Layer.provide(base))).pipe(
		Effect.provideService(References.MinimumLogLevel, 'Warn')
	);
	const as = (person: PersonId) =>
		HallApi.clientInProcess.pipe(Effect.provide(carry(person)), Effect.provideContext(context));
	const [ada, bo, pia] = yield* Effect.all([as('ada'), as('bo'), as('pia')]);
	return { ada, bo, pia };
});

type Client = Effect.Success<ReturnType<typeof openHall>>['ada'];

const sortedBy = (by: 'title' | 'archivedAt' | 'archivedBy', filters: object = {}) => ({
	search: '',
	filters: { archived: [true, false], ...filters },
	sort: { by, descending: true },
	take: 25 as const,
	after: null
});

const rowsOf = Effect.fn(function* (
	client: Client,
	atLeast: ReadonlyArray<{ readonly stream: string; readonly version: number }>
) {
	yield* client.PosterCount({ search: '', filters: {} }, { atLeast });
	const { entries } = yield* client.PosterPage(sortedBy('archivedAt'));
	return entries.map(({ record }) => record);
});

const waited = <A, E, R>(change: Effect.Effect<A, E, R>) =>
	Effect.tap(change, () => Effect.sleep('5 millis'));

const hung = Effect.fn(function* ({ ada, bo }: { readonly ada: Client; readonly bo: Client }) {
	const made = receiptsOf(
		yield* Effect.all([
			ada.CreatePoster({ id: 'fair', title: 'Fair' }),
			ada.CreatePoster({ id: 'gala', title: 'Gala' }),
			ada.CreatePoster({ id: 'open', title: 'Open day' })
		])
	);
	const gala = yield* waited(ada.ArchivePoster({ id: 'gala' }));
	const fair = yield* waited(bo.ArchivePoster({ id: 'fair' }));
	return [...made, ...gala.commits, ...fair.commits];
});

test('a list sorts by the day of the archive, and each row names the person', () =>
	run(
		Effect.gen(function* () {
			const people = yield* openHall();
			const rows = yield* rowsOf(people.ada, yield* hung(people));
			expect(rows.map(({ id, archivedBy }) => [id, archivedBy])).toEqual([
				['fair', 'Bo'],
				['gala', 'Ada'],
				['open', undefined]
			]);
			const [fair, gala, open] = rows;
			expect(fair?.archivedAt).toBeGreaterThan(gala?.archivedAt ?? Infinity);
			expect(open).not.toHaveProperty('archivedAt');
			const details = yield* people.ada.PosterDetails({ id: 'fair' });
			expect(details?.record).toEqual(fair);
		})
	));

test('a restored record has no day of an archive, and the next archive gives it a new one', () =>
	run(
		Effect.gen(function* () {
			const people = yield* openHall();
			const { ada, bo } = people;
			const [, before] = yield* rowsOf(ada, yield* hung(people));
			const { commits: restored } = yield* waited(bo.RestorePoster({ id: 'gala' }));
			const back = (yield* rowsOf(ada, restored)).find(({ id }) => id === 'gala');
			expect(back).toEqual({
				id: 'gala',
				title: 'Gala',
				revision: 3,
				archived: false,
				createdAt: before?.createdAt,
				changedAt: expect.any(Number)
			});
			expect(back?.changedAt).toBeGreaterThan(before?.changedAt ?? Infinity);
			const { commits } = yield* bo.ArchivePoster({ id: 'gala' });
			const [again] = yield* rowsOf(ada, commits);
			expect(again).toMatchObject({ id: 'gala', archivedBy: 'Bo' });
			expect(again?.archivedAt).toBeGreaterThan(before?.archivedAt ?? Infinity);
		})
	));

test('a later change of an archived record keeps the day and the person of the archive', () =>
	run(
		Effect.gen(function* () {
			const people = yield* openHall();
			const { ada, bo } = people;
			const [, before] = yield* rowsOf(ada, yield* hung(people));
			const { commits } = yield* bo.StainPoster({ id: 'gala' });
			const rows = yield* rowsOf(ada, commits);
			const found = yield* ada.PosterDetails({ id: 'gala' });
			const changedAt = found?.history[0]?.at;
			const stained = { ...before, title: 'Gala (stained)', revision: 3, changedAt };
			expect(rows.find(({ id }) => id === 'gala')).toEqual(stained);
			expect(found?.record).toEqual(stained);
		})
	));

test('a person who may not open a record cannot find out who archived it', () =>
	run(
		Effect.gen(function* () {
			const people = yield* openHall();
			const { ada, pia } = people;
			yield* rowsOf(ada, yield* hung(people));
			const everywhere = { archived: [true] };
			const found = (client: Client, search: string, filters: object = {}) =>
				client.PosterCount({ search, filters: { ...everywhere, ...filters } });
			expect(yield* found(ada, 'Bo')).toBe(1);
			expect(yield* found(ada, '', { archivedBy: [{ contains: 'Bo' }] })).toBe(1);
			for (const [search, filters] of [
				['Bo', {}],
				['', { archivedBy: [{ contains: 'Bo' }] }]
			] as const)
				expect(yield* Effect.flip(found(pia, search, filters))).toMatchObject({
					_tag: 'FieldUnseen'
				});
		})
	));

test(
	'a table with a higher version has the times of every earlier record, and who archived it',
	() =>
		run(
			Effect.gen(function* () {
				const { client } = yield* Effect.flatMap(startPostgres, (server) => server.emptyDatabase);
				const database: typeof client = Layer.succeedContext(yield* Layer.build(client));
				const baseOf = (model: Domain.Model.Any) =>
					Layer.merge(
						layerPostgres(database, { model }),
						oneProcessWith({}).pipe(Layer.provide(database))
					).pipe(Layer.orDie) as unknown as Parameters<typeof openHall>[0];
				yield* Effect.gen(function* () {
					const context = yield* Layer.build(formerLive.pipe(Layer.provide(baseOf(FormerHall)!)));
					const early = yield* FormerHallApi.clientInProcess.pipe(
						Effect.provide(carry('bo')),
						Effect.provideContext(context)
					);
					yield* early.CreatePoster({ id: 'fair', title: 'Fair' });
					yield* early.ArchivePoster({ id: 'fair' });
					const { commits: atLeast } = yield* early.StainPoster({ id: 'fair' });
					yield* early.PosterCount({ search: '', filters: {} }, { atLeast });
				}).pipe(Effect.scoped);
				const { ada } = yield* openHall(baseOf(Hall));
				const schedule = Schedule.spaced('20 millis');
				const { entries } = yield* ada
					.PosterPage(sortedBy('archivedAt'))
					.pipe(
						Effect.repeat({ until: ({ entries: [row] }) => row?.record.revision === 3, schedule })
					);
				const [row] = entries.map(({ record }) => record);
				expect(row).toMatchObject({ title: 'Fair (stained)', archived: true, archivedBy: 'Bo' });
				const details = yield* ada
					.PosterDetails({ id: 'fair' })
					.pipe(Effect.repeat({ until: (found) => found?.record.revision === 3, schedule }));
				const archive = details?.history.find(({ title }) => title === 'Archived');
				expect(row?.archivedAt).toBe(archive?.at);
				expect(row?.createdAt).toBe(details?.history.at(-1)?.at);
				expect(row?.changedAt).toBe(details?.history[0]?.at);
			})
		),
	60_000
);

test.each(['archivedAt', 'archivedBy'])('an own field %s stops the start and is named', (name) => {
	expect(() =>
		Records.Aggregate('Notice', {
			schema: Schema.Struct({ id: Schema.String, [name]: Schema.String }) as never,
			right: MayBorrow
		} as never)
	).toThrow(
		`Notice keeps the field ${name} itself, so leave it out of the schema or give yours another name`
	);
});
