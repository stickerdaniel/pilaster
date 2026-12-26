import * as Domain from '@alchemy.run/domain';
import * as DateTime from 'effect/DateTime';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import { RecordStore } from '#repo/source-domain';
import { GuardsLive, Sessions } from './acting-live.ts';
import {
	BookingCanceled,
	BookingCodes,
	BookingConfirmed,
	BookingDeclined,
	BookingDetail,
	BookingDetailLive,
	BookingEdit,
	BookingSubmission,
	BookingSubmitted,
	CodeClaimed,
	EVERY_CODE,
	RoomCalendar,
	type Booking
} from './booking.ts';
import {
	PersonAdded,
	PersonRecord,
	RoomAdded,
	TeamAdded,
	TeamRecord,
	type Person
} from './directory.ts';
import type { FixtureSet } from './fixtures.ts';
import { RepairRecord, Repairs } from './repairs/Repairs.ts';
import { RoomRecord } from './room.ts';
import { Rooms } from './rooms/Rooms.ts';
import {
	BookingActions,
	BookingCount,
	BookingLastPage,
	BookingList,
	BookingOptions,
	BookingPage,
	BookingPageWithoutWait,
	BookingRecord
} from './queries.ts';
import { QueriesLive } from './queries-live.ts';
import {
	BookingIndex,
	BookingIndexGate,
	BookingIndexLive,
	DirectoryIndex,
	DirectoryIndexLive,
	Tables
} from './tables.ts';

export class Demo extends Domain.Model('Demo', {
	aggregates: [RoomCalendar, BookingCodes, RoomRecord, RepairRecord, TeamRecord, PersonRecord],
	decisions: [BookingSubmission, BookingEdit],
	views: [BookingDetail, ...Rooms.views, ...Repairs.views],
	projections: [BookingIndex, DirectoryIndex, Rooms.projection, Repairs.projection],
	queries: [
		BookingList,
		BookingPage,
		BookingPageWithoutWait,
		BookingCount,
		BookingLastPage,
		BookingRecord,
		BookingActions,
		BookingOptions,
		...Rooms.queries,
		...Repairs.queries
	]
}) {}

export class DemoApi extends Domain.Api('DemoApi', { model: Demo }) {}

export const DemoHandlers = Layer.mergeAll(
	BookingDetailLive,
	BookingIndexLive,
	DirectoryIndexLive,
	QueriesLive,
	Rooms.layer,
	Repairs.layer
);

const DAY = 24 * 3_600_000;

type Actor = Pick<Person, 'id' | 'name'>;

const eventsOf = (booking: Booking, requester: Actor, by: Actor) => {
	const requested = { ...booking, status: 'requested' } as const;
	const confirmed = { ...booking, status: 'confirmed' } as const;
	return [
		new BookingSubmitted({ booking: requested, by: requester }),
		...{
			requested: [],
			confirmed: [new BookingConfirmed({ booking, by })],
			declined: [
				new BookingDeclined({ booking, by, message: 'The room is closed for repairs that day.' })
			],
			canceled: [
				new BookingConfirmed({ booking: confirmed, by }),
				new BookingCanceled({ booking, by: requester })
			]
		}[booking.status]
	].map((event, step) => ({
		event,
		at: DateTime.makeUnsafe(booking.start - 60 * DAY + step * (DAY / 4))
	}));
};

export const bookingHistory = ({ bookings, persons }: Pick<FixtureSet, 'bookings' | 'persons'>) => {
	const actors = persons.map(({ id, name }) => ({ id, name }));
	const nobody = { id: '', name: '' };
	return Map.groupBy(
		bookings.flatMap((booking, index) =>
			eventsOf(
				booking,
				actors.find(({ id }) => id === booking.personId) ?? nobody,
				actors[(index * 7) % actors.length] ?? nobody
			)
		),
		({ event }) => event.booking.roomId
	);
};

export const seed = (set: FixtureSet) =>
	Effect.gen(function* () {
		const [calendars, codes, rooms, repairs, teams, persons] = yield* Effect.all([
			RoomCalendar,
			BookingCodes,
			RoomRecord,
			RepairRecord,
			TeamRecord,
			PersonRecord
		]);
		const once = { commandId: 'seed' };
		const { id = '', name = '' } = set.persons[0] ?? {};
		const founder = { id, name };
		const directory = yield* Effect.all([
			...set.rooms.map((room) =>
				rooms.import(room.id, [new RoomAdded({ room, by: founder })], once)
			),
			...set.teams.map((team) => teams.import(team.id, [new TeamAdded({ team })], once)),
			...set.persons.map((person) => persons.import(person.id, [new PersonAdded({ person })], once))
		]);
		yield* Effect.forEach(directory, (receipt) => DirectoryIndex.caughtUp(receipt));
		yield* Effect.forEach(directory, (receipt) => Rooms.projection.caughtUp(receipt));
		const reported = yield* Effect.forEach(
			set.repairs,
			(record) => {
				const created = new RepairRecord.Created({
					record: { ...record, revision: 1, archived: false },
					by: founder
				});
				const archived = new RepairRecord.Archived({ record, by: founder });
				return repairs.import(record.id, record.archived ? [created, archived] : [created], once);
			},
			{ concurrency: 'unbounded' }
		);
		yield* Effect.forEach(reported, (receipt) => Repairs.projection.caughtUp(receipt));
		yield* codes.import(
			EVERY_CODE,
			set.bookings.map(({ id, code }) => new CodeClaimed({ code, bookingId: id })),
			once
		);
		const details = yield* BookingDetail;
		yield* Effect.forEach(
			bookingHistory(set),
			Effect.fnUntraced(function* ([roomId, events]) {
				const receipt = yield* calendars.import(roomId, events, once);
				yield* BookingIndex.caughtUp(receipt);
				yield* Effect.forEach(events, ({ event }, index) =>
					details.get(event.booking.id, { atLeast: { stream: receipt.stream, version: index + 1 } })
				);
			}),
			{ concurrency: 'unbounded' }
		);
	});

export const hostDemo = <Host, HostError, HostNeeds, StoreError, StoreNeeds>(
	host: Layer.Layer<Host, HostError, HostNeeds>,
	store: Layer.Layer<RecordStore, StoreError, StoreNeeds>
) =>
	Demo.layer(DemoHandlers).pipe(
		Layer.provide(host),
		Layer.provideMerge(GuardsLive),
		Layer.provideMerge(Layer.mergeAll(Tables.layer, BookingIndexGate.layer, Sessions.layer)),
		Layer.provide(store)
	);

export const layerDemo = (set: FixtureSet) =>
	Layer.effectDiscard(seed(set)).pipe(
		Layer.provideMerge(hostDemo(Domain.InMemory, RecordStore.layerMemory))
	);
