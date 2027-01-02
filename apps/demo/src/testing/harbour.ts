import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Layer from 'effect/Layer';
import * as References from 'effect/References';
import * as Schema from 'effect/Schema';
import * as Scope from 'effect/Scope';
import * as Admin from '#repo/core';
import { fieldTypes } from '#repo/fields';
import { connect, RecordMissing, RecordStore, RecordUnfit, snapshotOf } from '#repo/source-domain';
import { Caller, pagesOf } from '#repo/ui';
import {
	ActingPerson,
	carry,
	CurrentPerson,
	holds,
	MayChangeRooms,
	MayListBookings
} from '../acting.ts';
import { GuardsLive, PeopleLive, Sessions } from '../acting-live.ts';
import { Records } from '../records.ts';
import { Tables } from '../tables.ts';
import { visit } from './app.ts';
import { besideThePage } from './beside-the-page.ts';
import { withRows } from './rows.ts';

export const PEOPLE = {
	office: { id: '1', name: 'Arlo Ashdown', role: 'office', teamIds: [] },
	reception: { id: '10', name: 'Bea Birch', role: 'reception', teamIds: [] }
} as const;
export type Role = keyof typeof PEOPLE;

const aTime = { admin: { kind: 'dateTime' } } as const;
const Filled = Schema.String.check(Schema.isNonEmpty());
const AtLeastOne = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1));

const Languages = Admin.Languages({ en: 'English', de: 'German' });

export type Release = 'first' | 'fields' | 'record';

export const harbourAt = (release: Release) => {
	const text = release === 'fields' ? (Filled as unknown as typeof Schema.String) : Schema.String;
	const number = release === 'fields' ? (AtLeastOne as unknown as typeof Schema.Int) : Schema.Int;
	const Leg = Schema.Struct({ id: Schema.String, port: text, days: number });
	const LooseLegs = Admin.Parts(Leg, { title: 'port' });
	const StrictLegs = LooseLegs.check(
		Schema.makeFilter(
			(legs) =>
				new Set(legs.map(({ port }) => port)).size === legs.length || 'Name each port only once.'
		),
		Schema.makeFilter(
			(legs) =>
				!legs.some(({ port }) => (port[0] as string).toUpperCase() === 'X') || 'X is no port.'
		)
	) as unknown as typeof LooseLegs;
	const Fields = Schema.Struct({
		id: Schema.String,
		name: Filled,
		berth: text,
		crew: number,
		note: text,
		permit: text,
		fee: number,
		motto: Languages.text(Schema.String, { en: text }),
		legs: release === 'fields' ? StrictLegs : LooseLegs,
		start: Schema.Int.annotate(aTime),
		end: Schema.Int.annotate(aTime)
	});
	const Boat =
		release === 'record'
			? (Fields.check(
					Schema.makeFilter(
						({ berth, crew }) =>
							berth !== '' ||
							crew > 0 || { path: ['berth'], issue: 'A boat without crew needs a berth.' }
					)
				) as unknown as typeof Fields)
			: Fields;

	class BoatCalled extends Domain.Event('BoatCalled', snapshotOf(Boat)) {}
	class CallBoat extends Domain.Command('CallBoat', {
		middleware: [ActingPerson, MayListBookings],
		input: { id: Schema.String, name: Boat.fields.name },
		events: [BoatCalled],
		rejects: [RecordMissing, RecordUnfit]
	}) {}
	class BoatRecord extends Records.Aggregate('Boat', {
		schema: Boat,
		right: MayListBookings,
		deletes: MayChangeRooms,
		access: {
			permit: { readOnly: ({ person }) => person.role === 'reception' },
			fee: {
				hidden: ({ person, values }) => person.role === 'reception' && values?.name !== 'Open'
			}
		},
		commands: [CallBoat],
		decide: { CallBoat: (_, { name }) => ({ name }) }
	}) {}
	class Boats extends Records.Resource('Boats', {
		from: BoatRecord,
		right: MayListBookings,
		title: 'name',
		list: ['name', 'berth', 'crew', 'permit'],
		editInList: ['name', 'berth', 'crew'],
		sorts: ['name'],
		onMany: ['Archive', 'Restore'],
		imports: MayListBookings,
		copies: true,
		calendar: { title: 'Plan', start: 'start', end: 'end' },
		actions: [
			Admin.Action('CallBoat', {
				command: CallBoat,
				right: MayListBookings,
				title: 'Call',
				on: BoatRecord.schema,
				given: { id: 'id' },
				many: true
			})
		]
	}) {}
	const resources = Records.all(Boats);
	class Harbour extends Domain.Model('Harbour', resources) {}
	class HarbourApi extends Domain.Api('HarbourApi', { model: Harbour }) {}
	class HarbourAdmin extends Admin.Panel('HarbourAdmin', {
		serves: HarbourApi,
		resources: [Boats]
	}) {}
	const harbour = connect(HarbourApi);
	return {
		Boats,
		HarbourApi,
		HarbourAdmin,
		server: resources.guards.pipe(Layer.provideMerge(Harbour.layer(resources.layer))),
		sources: harbour.sources(Boats).pipe(Layer.provide(harbour.layer))
	};
};

export const openHarbour = Effect.gen(function* () {
	const kept = yield* Layer.build(
		Layer.merge(GuardsLive, PeopleLive).pipe(
			Layer.provideMerge(Layer.mergeAll(Tables.layer, Sessions.layer)),
			Layer.provideMerge(Layer.merge(RecordStore.layerMemory, Domain.InMemory))
		)
	);
	const { persons } = yield* Effect.provide(Tables, kept);
	yield* persons.write(
		Object.values(PEOPLE).map((row) => ({ id: row.id, row, stream: 'script', seq: 1 }))
	);
	const serve = Effect.fnUntraced(function* (release: Release) {
		const scope = yield* Scope.make();
		const stop = Scope.close(scope, Exit.void);
		yield* Effect.addFinalizer(() => stop);
		const { HarbourApi, HarbourAdmin, server, sources } = harbourAt(release);
		const services = yield* Layer.build(
			server.pipe(Layer.provideMerge(Layer.succeedContext(kept)))
		).pipe(Scope.provide(scope), Effect.provideService(References.MinimumLogLevel, 'Warn'));
		const client = withRows(
			yield* Effect.provide(
				HarbourApi.clientInProcess,
				Layer.merge(Layer.succeedContext(services), carry(Effect.succeed('1:script')))
			),
			HarbourApi,
			services
		);
		const inProcess = besideThePage(HarbourApi, services);
		const asCaller = Layer.unwrap(
			Effect.map(Caller, ({ token }) => inProcess.pipe(Layer.provide(carry(token))))
		);
		const views = pagesOf(HarbourAdmin, {
			title: 'Harbour',
			fieldTypes,
			sources: sources.pipe(Layer.provide(asCaller)),
			person: CurrentPerson,
			holds,
			account: ({ name }) => ({ name, detail: 'Harbour' })
		});
		const open = (url: string, role: Role = 'office') =>
			Effect.tap(
				visit('', { url, person: PEOPLE[role].id, views, measured: true }),
				({ answered }) => answered
			);
		return { client, open, stop, views };
	});
	return serve;
});
