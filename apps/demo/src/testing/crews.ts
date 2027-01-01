import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as References from 'effect/References';
import * as Schema from 'effect/Schema';
import * as Admin from '#repo/core';
import { fieldTypes } from '#repo/fields';
import { connect, RecordStore } from '#repo/source-domain';
import { Caller, pagesOf } from '#repo/ui';
import { ActingPerson, carry, CurrentPerson, holds } from '../acting.ts';
import { GuardsLive, Sessions } from '../acting-live.ts';
import { personWith } from '../ChoosePerson.ts';
import { Records } from '../records.ts';
import { Tables } from '../tables.ts';
import { besideThePage } from './beside-the-page.ts';
import { visit } from './app.ts';
import { withRows } from './rows.ts';

const Named = { id: Schema.String, name: Schema.String };
const right = ActingPerson;

class CrewRecord extends Records.Aggregate('Crew', { schema: Schema.Struct(Named), right }) {}
class Crews extends Records.Resource('Crews', {
	from: CrewRecord,
	right,
	title: 'name',
	lists: [
		{ of: () => Tours, through: 'crew' },
		{ of: () => Shifts, through: 'crew' }
	]
}) {}

class ZoneRecord extends Records.Aggregate('Zone', { schema: Schema.Struct(Named), right }) {}
class Zones extends Records.Resource('Zones', {
	from: ZoneRecord,
	right,
	title: 'name',
	lists: [
		{ of: () => Borders, through: 'zone' },
		{ of: () => Tours, through: 'zone' }
	]
}) {}

const toCrew = Schema.String.pipe(Admin.refersTo(() => CrewRecord.schema));
const toZone = Schema.String.pipe(Admin.refersTo(() => ZoneRecord.schema));

const Tour = Schema.Struct({ crew: toCrew, zone: toZone });
class TourRecord extends Records.Link('Tour', {
	schema: Tour,
	between: ['crew', 'zone'],
	right
}) {}
class Tours extends Records.Resource('Tours', { from: TourRecord, right }) {}

const time = Schema.Int.annotate({ admin: { kind: 'dateTime' } });
const Shift = Schema.Struct({ crew: toCrew, zone: toZone, start: time, end: time });
class ShiftRecord extends Records.Link('Shift', {
	schema: Shift,
	between: ['crew', 'zone'],
	right
}) {}
class Shifts extends Records.Resource('Shifts', {
	from: ShiftRecord,
	right,
	calendar: { start: 'start', end: 'end' }
}) {}

const Border = Schema.Struct({ zone: toZone, neighbour: toZone });
class BorderRecord extends Records.Link('Border', {
	schema: Border,
	between: ['zone', 'neighbour'],
	right
}) {}
class Borders extends Records.Resource('Borders', { from: BorderRecord, right }) {}

const made = [Crews, Zones, Tours, Shifts, Borders] as const;
const resources = Records.all(...made);
class Round extends Domain.Model('Round', resources) {}
class RoundApi extends Domain.Api('RoundApi', { model: Round }) {}
class RoundAdmin extends Admin.Panel('RoundAdmin', { serves: RoundApi, resources: made }) {}

const round = connect(RoundApi);

const server = resources.guards.pipe(
	Layer.provideMerge(Round.layer(resources.layer)),
	Layer.provide(Domain.InMemory),
	Layer.provideMerge(GuardsLive),
	Layer.provideMerge(Layer.mergeAll(Tables.layer, Sessions.layer)),
	Layer.provideMerge(RecordStore.layerMemory)
);

export const openCrews = Effect.gen(function* () {
	const services = yield* Layer.build(server).pipe(
		Effect.provideService(References.MinimumLogLevel, 'Warn')
	);
	const { persons } = yield* Effect.provide(Tables, services);
	const row = personWith('1');
	yield* persons.write([{ id: row.id, row, stream: 'script', seq: 1 }]);
	const inProcess = besideThePage(RoundApi, services);
	const client = withRows(
		yield* Effect.provide(
			RoundApi.clientInProcess,
			Layer.merge(Layer.succeedContext(services), carry(Effect.succeed('1:script')))
		),
		RoundApi,
		services
	);
	const asCaller = Layer.unwrap(
		Effect.map(Caller, ({ token }) => inProcess.pipe(Layer.provide(carry(token))))
	);
	const views = pagesOf(RoundAdmin, {
		title: 'Round',
		fieldTypes,
		sources: round.sources(...made).pipe(Layer.provide(round.layer), Layer.provide(asCaller)),
		person: CurrentPerson,
		holds,
		account: ({ name }) => ({ name, detail: 'Round' })
	});
	const named = (name: string) => ({ id: name.toLowerCase(), name });
	yield* Effect.forEach(['Ada', 'Ben'], (name) => client.CreateCrew(named(name)));
	yield* Effect.forEach(['North', 'South', 'West'], (name) => client.CreateZone(named(name)));
	const open = Effect.fn(function* (url: string) {
		const session = yield* visit('', { url, person: row.id, views });
		const answered = Effect.sleep('5 millis').pipe(
			Effect.andThen(session.answered),
			Effect.repeat({ times: 2 })
		);
		yield* answered;
		return { ...session, answered };
	});
	return { client, open };
});
