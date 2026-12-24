import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import {
	BookingCanceled,
	BookingConfirmed,
	BookingDeclined,
	BookingDetail,
	BookingSubmitted,
	RoomCalendar,
	type Booking
} from './booking.ts';
import {
	PersonAdded,
	PersonRecord,
	RoomAdded,
	RoomRecord,
	TeamAdded,
	TeamRecord
} from './directory.ts';
import type { FixtureSet } from './fixtures.ts';
import {
	BookingCount,
	BookingLastPage,
	BookingList,
	BookingListWithoutWait,
	BookingOptions,
	BookingPage,
	QueriesLive
} from './queries.ts';
import {
	BookingIndex,
	BookingIndexGate,
	BookingIndexLive,
	DirectoryIndex,
	DirectoryIndexLive,
	Tables
} from './tables.ts';

export class Demo extends Domain.Model('Demo', {
	aggregates: [RoomCalendar, RoomRecord, TeamRecord, PersonRecord],
	views: [BookingDetail],
	projections: [BookingIndex, DirectoryIndex],
	queries: [
		BookingList,
		BookingListWithoutWait,
		BookingPage,
		BookingCount,
		BookingLastPage,
		BookingOptions
	]
}) {}

export class DemoApi extends Domain.Api('DemoApi', { model: Demo }) {}

export const DemoHandlers = Layer.mergeAll(BookingIndexLive, DirectoryIndexLive, QueriesLive);

const recorded = {
	requested: BookingSubmitted,
	confirmed: BookingConfirmed,
	declined: BookingDeclined,
	canceled: BookingCanceled
};

export const bookingHistory = (bookings: readonly Booking[]) =>
	Map.groupBy(
		bookings.map((booking) => new recorded[booking.status]({ booking })),
		({ booking }) => booking.roomId
	);

const seed = (set: FixtureSet) =>
	Effect.gen(function* () {
		const [calendars, rooms, teams, persons] = yield* Effect.all([
			RoomCalendar,
			RoomRecord,
			TeamRecord,
			PersonRecord
		]);
		const once = { commandId: 'seed' };
		const directory = yield* Effect.all([
			...set.rooms.map((room) => rooms.import(room.id, [new RoomAdded({ room })], once)),
			...set.teams.map((team) => teams.import(team.id, [new TeamAdded({ team })], once)),
			...set.persons.map((person) => persons.import(person.id, [new PersonAdded({ person })], once))
		]);
		yield* Effect.forEach(directory, (receipt) => DirectoryIndex.caughtUp(receipt));
		const details = yield* BookingDetail;
		for (const [roomId, events] of bookingHistory(set.bookings)) {
			const receipt = yield* calendars.import(roomId, events, once);
			yield* BookingIndex.caughtUp(receipt);
			yield* Effect.forEach(events, ({ booking }, index) =>
				details.get(booking.id, { atLeast: { stream: receipt.stream, version: index + 1 } })
			);
		}
	});

export const layerDemo = (set: FixtureSet) =>
	Layer.effectDiscard(seed(set)).pipe(
		Layer.provideMerge(Demo.layer(DemoHandlers)),
		Layer.provide(Domain.InMemory),
		Layer.provideMerge(Layer.merge(Tables.layer, BookingIndexGate.layer))
	);
