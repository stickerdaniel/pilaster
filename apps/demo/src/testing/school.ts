import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as References from 'effect/References';
import * as Schema from 'effect/Schema';
import * as Admin from '#repo/core';
import { fieldTypes } from '#repo/fields';
import {
	connect,
	RecordArchived,
	RecordMissing,
	RecordStore,
	RecordUnfit,
	snapshotOf
} from '#repo/source-domain';
import { Caller, pagesOf } from '#repo/ui';
import { ActingPerson, carry, holds, MayOpenRooms } from '../acting.ts';
import { GuardsLive, PeopleLive, Sessions } from '../acting-live.ts';
import { personWith } from '../ChoosePerson.ts';
import { Records } from '../records.ts';
import { Tables } from '../tables.ts';
import { besideThePage } from './beside-the-page.ts';
import { withRows } from './rows.ts';
import { PEOPLE } from './stall.ts';

const right = MayOpenRooms;
const Kind = Admin.Choice({ trip: 'A trip', lesson: 'A lesson' });
const Place = Admin.Choice({ house: 'In the house', lake: 'At the lake' });
const Outing = Schema.Struct({ id: Schema.String, name: Schema.String, kind: Kind, place: Place });

const own = {
	middleware: [ActingPerson, right],
	input: { id: Schema.String },
	rejects: [RecordMissing, RecordArchived, RecordUnfit]
} as const;
class OutingTaught extends Domain.Event('OutingTaught', snapshotOf(Outing)) {}
class TeachOuting extends Domain.Command('TeachOuting', { ...own, events: [OutingTaught] }) {}
class OutingStarted extends Domain.Event('OutingStarted', snapshotOf(Outing)) {}
class StartOuting extends Domain.Command('StartOuting', { ...own, events: [OutingStarted] }) {}
class OutingPlanned extends Domain.Event('OutingPlanned', snapshotOf(Outing)) {}
class PlanOuting extends Domain.Command('PlanOuting', {
	...own,
	input: { id: Schema.String, kind: Kind, place: Place },
	events: [OutingPlanned]
}) {}

class OutingRecord extends Records.Aggregate('Outing', {
	schema: Outing,
	right,
	when: { place: { while: { kind: ['trip'] }, needed: true, else: 'house' } },
	commands: [TeachOuting, StartOuting, PlanOuting],
	decide: {
		TeachOuting: () => ({ kind: 'lesson' as const }),
		StartOuting: () => ({ kind: 'trip' as const }),
		PlanOuting: (_, { kind, place }) => ({ kind, place })
	}
}) {}

const Teach = Admin.Action('TeachOuting', {
	command: TeachOuting,
	right,
	on: OutingRecord.schema,
	title: 'Make it a lesson',
	done: 'made a lesson',
	when: { kind: ['trip'] },
	sets: { kind: 'lesson' },
	given: { id: 'id' },
	undoneBy: StartOuting
});
const Start = Admin.Action('StartOuting', {
	command: StartOuting,
	right,
	on: OutingRecord.schema,
	title: 'Make it a trip',
	done: 'made a trip',
	when: { kind: ['lesson'] },
	sets: { kind: 'trip' },
	given: { id: 'id' },
	undoneBy: TeachOuting
});
const Plan = Admin.Action('PlanOuting', {
	command: PlanOuting,
	right,
	on: OutingRecord.schema,
	title: 'Plan again',
	submit: 'Plan outing',
	done: 'planned',
	given: { id: 'id' }
});

class Outings extends Records.Resource('Outings', {
	from: OutingRecord,
	right,
	title: 'name',
	list: ['name', 'kind', 'place'],
	editInList: ['kind', 'place'],
	actions: [Teach, Start, Plan]
}) {}

const Errand = Schema.Struct({ ...Outing.fields, covered: Schema.Boolean });
const onTrips = { while: { kind: ['trip'] } } as const;
class ErrandRecord extends Records.Aggregate('Errand', {
	schema: Errand,
	right,
	when: { place: { ...onTrips, else: 'house' }, covered: { ...onTrips, else: true } }
}) {}
class Errands extends Records.Resource('Errands', { from: ErrandRecord, right, title: 'name' }) {}

const resources = Records.all(Outings, Errands);
class School extends Domain.Model('School', resources) {}
class SchoolApi extends Domain.Api('SchoolApi', { model: School }) {}
class SchoolAdmin extends Admin.Panel('SchoolAdmin', {
	serves: SchoolApi,
	resources: [Outings, Errands]
}) {}
const school = connect(SchoolApi);

const server = resources.guards.pipe(
	Layer.provideMerge(School.layer(resources.layer)),
	Layer.provide(Domain.InMemory),
	Layer.provideMerge(Layer.merge(GuardsLive, PeopleLive)),
	Layer.provideMerge(Layer.mergeAll(Tables.layer, Sessions.layer)),
	Layer.provideMerge(RecordStore.layerMemory)
);

export const openSchool = Effect.gen(function* () {
	const services = yield* Layer.build(server).pipe(
		Effect.provideService(References.MinimumLogLevel, 'Warn')
	);
	const { persons } = yield* Effect.provide(Tables, services);
	yield* persons.write([{ id: PEOPLE.office.id, row: PEOPLE.office, stream: 'script', seq: 1 }]);
	const inProcess = besideThePage(SchoolApi, services);
	const client = withRows(
		yield* Effect.provide(
			SchoolApi.clientInProcess,
			Layer.merge(
				Layer.succeedContext(services),
				carry(Effect.succeed(`${PEOPLE.office.id}:script`))
			)
		),
		SchoolApi,
		services
	);
	const asCaller = Layer.unwrap(
		Effect.map(Caller, ({ token }) => inProcess.pipe(Layer.provide(carry(token))))
	);
	const views = pagesOf(SchoolAdmin, {
		title: 'School',
		fieldTypes,
		sources: school
			.sources(Outings, Errands)
			.pipe(Layer.provide(school.layer), Layer.provide(asCaller)),
		person: personWith,
		holds,
		account: ({ name }) => ({ name, detail: 'School' })
	});
	const outings = [
		{ id: 'swim', name: 'Swimming', kind: 'trip', place: 'lake' },
		{ id: 'choir', name: 'Choir', kind: 'trip', place: 'house' },
		{ id: 'maths', name: 'Maths', kind: 'lesson', place: 'house' }
	] as const;
	for (const outing of outings) {
		const { commits } = yield* client.CreateOuting(outing);
		yield* client.OutingDetails({ id: outing.id }, { atLeast: commits });
	}
	const stored = (id: string) =>
		Effect.map(
			Effect.all([client.OutingDetails({ id }), client.ErrandDetails({ id })]),
			([outing, errand]) => (outing ?? errand)?.record
		);
	return { client, views, stored };
});
