import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Latch from 'effect/Latch';
import * as Layer from 'effect/Layer';
import * as References from 'effect/References';
import * as Schema from 'effect/Schema';
import * as Struct from 'effect/Struct';
import * as Admin from '#repo/core';
import { fieldTypes } from '#repo/fields';
import { connect, RecordStore } from '#repo/source-domain';
import { Caller, pagesOf, queriesOf } from '#repo/ui';
import { carry, holds, MayListBookings, MayChangeRooms } from '../acting.ts';
import { GuardsLive, PeopleLive, Sessions } from '../acting-live.ts';
import { personWith } from '../ChoosePerson.ts';
import { Records } from '../records.ts';
import { Tables } from '../tables.ts';

const PEOPLE = [
	{ id: '1', name: 'Arlo Ashdown', role: 'office', teamIds: [] },
	{ id: '10', name: 'Bea Birch', role: 'reception', teamIds: [] }
] as const;

const Song = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	status: Admin.Choice({ open: 'Open', played: 'Played' })
});
class SongRecord extends Records.Aggregate('Song', {
	schema: Song,
	right: MayChangeRooms,
	ordered: true
}) {}

class Played extends Records.Lens('Played', {
	from: SongRecord,
	title: 'Played songs',
	where: () => ({ status: 'played' })
}) {}

class ByName extends Records.Lens('ByName', {
	from: SongRecord,
	title: 'Songs by name',
	where: () => ({}),
	sort: { by: 'name' }
}) {}

class Songs extends Records.Resource('Songs', {
	from: SongRecord,
	right: MayListBookings,
	title: 'name',
	sorts: ['name'],
	filters: ['status'],
	lenses: [Played, ByName]
}) {}

const Album = Schema.Struct({ id: Schema.String, name: Schema.String });
class AlbumRecord extends Records.Aggregate('Album', {
	schema: Album,
	right: MayChangeRooms,
	ordered: true
}) {}

const Track = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	albumId: Schema.String.pipe(Admin.refersTo(() => AlbumRecord.schema))
});
class TrackRecord extends Records.Aggregate('Track', {
	schema: Track,
	right: MayChangeRooms,
	ordered: { within: 'albumId' }
}) {}

class Tracks extends Records.Resource('Tracks', {
	from: TrackRecord,
	right: MayListBookings,
	title: 'name',
	sorts: ['name'],
	filters: ['albumId']
}) {}

class Albums extends Records.Resource('Albums', {
	from: AlbumRecord,
	right: MayListBookings,
	title: 'name',
	sorts: ['name'],
	search: ['name'],
	sort: { by: 'name', descending: true },
	lists: [{ of: () => Tracks, through: 'albumId' }]
}) {}

const TracksThere = Admin.Metric('TracksThere', { of: Tracks });

const resources = Records.all(Songs, Albums, Tracks);
class Ranks extends Domain.Model('Ranks', resources) {}
class RanksApi extends Domain.Api('RanksApi', { model: Ranks }) {}
class RanksAdmin extends Admin.Panel('RanksAdmin', {
	serves: RanksApi,
	resources: [Songs, Albums, Tracks],
	cards: [{ inRowsOf: Albums, through: 'albumId', metrics: [TracksThere] }]
}) {}

const ranks = connect(RanksApi);

const server = resources.guards.pipe(
	Layer.provideMerge(Ranks.layer(resources.layer)),
	Layer.provide(Domain.InMemory),
	Layer.provide(PeopleLive),
	Layer.provideMerge(GuardsLive),
	Layer.provideMerge(Layer.mergeAll(Tables.layer, Sessions.layer)),
	Layer.provideMerge(RecordStore.layerMemory)
);

export const openRanks = Effect.fn(function* (count: number, albums: readonly number[]) {
	const services = yield* Layer.build(server).pipe(
		Effect.provideService(References.MinimumLogLevel, 'Warn')
	);
	const { persons } = yield* Effect.provide(Tables, services);
	for (const [seq, row] of PEOPLE.entries())
		yield* persons.write([{ id: row.id, row, stream: 'script', seq: seq + 1 }]);
	const inProcess = RanksApi.layerClientInProcess.pipe(
		Layer.provide(Layer.succeedContext(services))
	);
	const client = yield* Effect.provide(
		RanksApi.clientInProcess,
		Layer.merge(Layer.succeedContext(services), carry(Effect.succeed(`${PEOPLE[0].id}:script`)))
	);
	for (let number = 1; number <= count; number += 1) {
		const status = number % 2 === 0 ? ('played' as const) : ('open' as const);
		yield* client.CreateSong({ id: `s${number}`, name: `Song ${number}`, status });
		yield* Effect.sleep('2 millis');
	}
	for (const [index, tracks] of albums.entries()) {
		const albumId = `al${index + 1}`;
		yield* client.CreateAlbum({ id: albumId, name: `Album ${index + 1}` });
		for (let number = 1; number <= tracks; number += 1) {
			yield* client.CreateTrack({ id: `${albumId}-${number}`, name: `Track ${number}`, albumId });
			yield* Effect.sleep('2 millis');
		}
	}
	const asCaller = Layer.unwrap(
		Effect.map(Caller, ({ token }) => inProcess.pipe(Layer.provide(carry(token))))
	);
	const moves = Latch.makeUnsafe(true);
	let sent = 0;
	const { Source } = queriesOf(Songs);
	const gated = Layer.effect(
		Source,
		Effect.map(Source, (source) => ({
			...source,
			run: ((...asked) => {
				sent += 1;
				return Effect.andThen(Latch.await(moves), source.run(...asked));
			}) as typeof source.run
		}))
	);
	const sources = Layer.mergeAll(
		ranks.sources(Songs),
		ranks.sources(Albums),
		ranks.sources(Tracks)
	).pipe(Layer.provide(ranks.layer), Layer.provide(asCaller));
	const views = pagesOf(RanksAdmin, {
		title: 'Ranks',
		fieldTypes,
		sources: gated.pipe(Layer.provideMerge(sources)),
		person: personWith,
		holds,
		account: ({ name }) => ({ name, detail: 'Ranks' })
	});
	const move = (id: string, after: string | null, before: string | null) =>
		client.ReorderSong({ id, after, before });
	const searchView = (search: string) =>
		Effect.gen(function* () {
			const { team } = yield* client.PilasterPulse({ desk: null, team: null });
			for (const { version, ...view } of team?.views ?? [])
				yield* client.PilasterShareViews({
					change: {
						_tag: 'KeepView',
						view: {
							...Struct.pick(view, ['id', 'name', 'resource', 'filters', 'sort']),
							search
						},
						replaces: version
					}
				});
		});
	const [{ id }] = PEOPLE;
	const lowered = { ...PEOPLE[0], role: 'reception' as const };
	return {
		views,
		moves,
		lower: persons.write([{ id, row: lowered, stream: 'script', seq: PEOPLE.length + 1 }]),
		move,
		searchView,
		sent: () => sent,
		archive: (id: string) => client.ArchiveSong({ id })
	};
});
