import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Latch from 'effect/Latch';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import * as References from 'effect/References';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import * as Struct from 'effect/Struct';
import * as Admin from '#repo/core';
import { PanelSource } from '#repo/core/internal';
import { fieldTypes } from '#repo/fields';
import { connect, RecordStore } from '#repo/source-domain';
import { Caller, pagesOf, queriesOf } from '#repo/ui';
import {
	carry,
	CurrentPerson,
	holds,
	MayChangeRooms,
	MayListBookings,
	MayOpenRooms
} from '../acting.ts';
import { GuardsLive, Sessions } from '../acting-live.ts';
import { Records } from '../records.ts';
import { Tables } from '../tables.ts';
import { besideThePage } from './beside-the-page.ts';
import { withRows } from './rows.ts';

export const PEOPLE = {
	office: { id: '1', name: 'Arlo Ashdown', role: 'office', teamIds: [] },
	reception: { id: '10', name: 'Bea Birch', role: 'reception', teamIds: [] },
	member: { id: '2', name: 'Cleo Crane', role: 'member', teamIds: [] }
} as const;
export type Role = keyof typeof PEOPLE;

const aTime = { admin: { kind: 'dateTime' } } as const;

const Bay = Schema.Struct({ id: Schema.String, name: Schema.String, width: Schema.Int });

type Hiding = Admin.Rule<{ readonly role: string }, { readonly id: string }>;
export const closed: { bay: Record<string, Hiding>; shift: Record<string, Hiding> } = {
	bay: {},
	shift: {}
};
export const forReception: Hiding = { hidden: ({ person }) => person.role === 'reception' };

class BayRecord extends Records.Aggregate('Bay', {
	schema: Bay,
	right: MayOpenRooms,
	deletes: MayChangeRooms,
	access: {
		get name() {
			return closed.bay.name;
		},
		get width() {
			return closed.bay.width;
		}
	}
}) {}

class Bays extends Records.Resource('Bays', {
	from: BayRecord,
	right: MayOpenRooms,
	title: 'name',
	note: ({ width }) => `${width} m wide`
}) {}

const Client = Schema.Struct({ id: Schema.String, name: Schema.String });
class ClientRecord extends Records.Aggregate('Client', {
	schema: Client,
	right: MayOpenRooms,
	deletes: MayChangeRooms
}) {}

class Clients extends Records.Resource('Clients', {
	from: ClientRecord,
	right: MayOpenRooms,
	title: 'name'
}) {}

const Shift = Schema.Struct({
	id: Schema.String,
	task: Schema.String,
	clientIds: Schema.Array(Schema.String.pipe(Admin.refersTo(() => ClientRecord.schema))),
	bayId: Schema.NullOr(Schema.String.pipe(Admin.refersTo(() => BayRecord.schema))),
	start: Schema.Int.annotate(aTime),
	end: Schema.Int.annotate(aTime),
	state: Admin.Choice({ planned: 'Planned', agreed: 'Agreed', dropped: 'Dropped' }),
	cover: Admin.Choice({ open: 'Open', found: 'Found' })
});

class ShiftRecord extends Records.Aggregate('Shift', {
	schema: Shift,
	right: MayListBookings,
	deletes: MayChangeRooms,
	access: {
		get task() {
			return closed.shift.task;
		},
		get bayId() {
			return closed.shift.bayId;
		},
		get start() {
			return closed.shift.start;
		},
		get end() {
			return closed.shift.end;
		},
		get state() {
			return closed.shift.state;
		},
		get cover() {
			return closed.shift.cover;
		}
	}
}) {}

export class Shifts extends Records.Resource('Shifts', {
	from: ShiftRecord,
	right: MayListBookings,
	title: 'task',
	list: ['task', 'clientIds', 'bayId', 'start', 'end', 'state'],
	sorts: ['task'],
	calendar: {
		title: 'Shift plan',
		start: 'start',
		end: 'end',
		beside: 'bayId',
		name: ['clientIds', 'task'],
		outlined: { cover: ['open'] },
		where: { state: ['planned', 'agreed'] }
	}
}) {}

const resources = Records.all(Shifts, Bays, Clients);
class Yard extends Domain.Model('Yard', resources) {}
class YardApi extends Domain.Api('YardApi', { model: Yard }) {}
export class YardAdmin extends Admin.Panel('YardAdmin', {
	serves: YardApi,
	resources: [Shifts, Bays, Clients]
}) {}

const yard = connect(YardApi);

const server = resources.guards.pipe(
	Layer.provideMerge(Yard.layer(resources.layer)),
	Layer.provide(Domain.InMemory),
	Layer.provideMerge(GuardsLive),
	Layer.provideMerge(Layer.mergeAll(Tables.layer, Sessions.layer)),
	Layer.provideMerge(RecordStore.layerMemory)
);

const { Source } = queriesOf(Shifts);

export const openYard = Effect.gen(function* () {
	const services = yield* Layer.build(server).pipe(
		Effect.provideService(References.MinimumLogLevel, 'Warn')
	);
	const { persons } = yield* Effect.provide(Tables, services);
	let seq = 0;
	const rank = Effect.fn(function* (role: Role, now: Role) {
		const row = { ...PEOPLE[role], role: PEOPLE[now].role };
		yield* persons.write([{ id: row.id, row, stream: 'script', seq: (seq += 1) }]);
	});
	yield* Effect.forEach(Object.keys(PEOPLE) as readonly Role[], (role) => rank(role, role));
	const line = yield* Latch.make(true);
	const inProcess = besideThePage(YardApi, services);
	const sources = yard.sources(Shifts, Bays, Clients).pipe(Layer.provide(yard.layer));
	const as = (role: Role) => carry(Effect.succeed(`${PEOPLE[role].id}:script`));
	const client = withRows(
		yield* Effect.provide(
			YardApi.clientInProcess,
			Layer.merge(Layer.succeedContext(services), as('office'))
		),
		YardApi,
		services
	);
	const sourcesFor = (role: Role) =>
		sources.pipe(Layer.provide(inProcess.pipe(Layer.provide(as(role)))));
	const asCaller = Layer.unwrap(
		Effect.map(Caller, ({ token }) =>
			inProcess.pipe(Layer.provide(carry(Effect.andThen(Latch.await(line), token))))
		)
	);
	const gates = { reads: Latch.makeUnsafe(true), writes: Latch.makeUnsafe(true) };
	const pulses = { tellWho: true };
	const keeps = { removed: true };
	const known = <A extends { readonly removed: boolean }>(found: Option.Option<A>) =>
		keeps.removed ? found : Option.filter(found, ({ removed }) => !removed);
	const telling = Layer.effect(
		PanelSource,
		Effect.map(PanelSource, ({ pulse, ...panel }) => ({
			...panel,
			...(pulse && {
				pulse: (asked: Parameters<typeof pulse>[0]) =>
					Effect.map(pulse(asked), (answer) =>
						pulses.tellWho ? answer : Struct.omit(answer, ['person'])
					)
			})
		}))
	);
	const gated = Layer.effect(
		Source,
		Effect.map(Source, (source) => ({
			...source,
			list: ((...asked) =>
				Effect.andThen(Latch.await(gates.reads), source.list(...asked))) as typeof source.list,
			get: (...asked) => Effect.map(source.get(...asked), known),
			...(source.watch && {
				watch: (...asked: Parameters<typeof source.watch>) =>
					Stream.map(source.watch?.(...asked) ?? Stream.empty, known)
			}),
			run: ((...asked) =>
				Effect.andThen(Latch.await(gates.writes), source.run(...asked))) as typeof source.run
		}))
	);
	const views = pagesOf(YardAdmin, {
		title: 'Yard',
		fieldTypes,
		sources: Layer.merge(gated, telling).pipe(
			Layer.provideMerge(sources.pipe(Layer.provide(asCaller)))
		),
		person: CurrentPerson,
		holds,
		account: ({ name }) => ({ name, detail: 'Yard' })
	});
	return { client, sourcesFor, views, rank, line, gates, pulses, keeps };
});
