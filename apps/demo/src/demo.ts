import * as Domain from '@alchemy.run/domain';
import * as DateTime from 'effect/DateTime';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import { RecordStore } from '#repo/source-domain';
import { GuardsLive, PeopleLive, Sessions } from './acting-live.ts';
import {
	BookingCanceled,
	BookingCodes,
	BookingConfirmed,
	BookingDeclined,
	BookingDetail,
	BookingEdit,
	BookingRepetition,
	BookingSubmission,
	BookingSubmitted,
	codeAggregates,
	CodeClaim,
	CodeClaimed,
	CodeCounter,
	CodesImported,
	counted,
	EVERY_NUMBER,
	numberIn,
	NumbersImported,
	RoomCalendar,
	shardOf,
	type Booking
} from './booking.ts';
import { CalendarLinks, RoomLink } from './calendar-link.ts';
import { PersonAdded, PersonRecord, TeamAdded, TeamRecord, type Person } from './directory.ts';
import type { FixtureSet } from './fixtures.ts';
import { LocationRecord, Locations } from './locations/Locations.ts';
import { PartRecord } from './parts/part.ts';
import { Parts } from './parts/Parts.ts';
import { RepairRecord, Repairs } from './repairs/Repairs.ts';
import { RoomAdded, RoomAddition, RoomEdit, RoomRecord } from './room.ts';
import { Records } from './records.ts';
import { Rooms } from './rooms/Rooms.ts';
import {
	BookingActions,
	BookingCount,
	BookingLastPage,
	BookingList,
	BookingOptions,
	BookingPage,
	BookingPageWithoutWait,
	BookingRecord,
	BookingTally
} from './queries.ts';
import { BookingDetailLive, QueriesLive } from './queries-live.ts';
import {
	BookingIndex,
	BookingIndexGate,
	BookingIndexLive,
	DirectoryIndex,
	DirectoryIndexLive,
	Tables
} from './tables.ts';

const resources = Records.all(Rooms, Repairs, Parts, Locations);

export class Demo extends Domain.Model('Demo', {
	aggregates: [
		RoomCalendar,
		...codeAggregates,
		CalendarLinks,
		TeamRecord,
		PersonRecord,
		...resources.aggregates
	],
	decisions: [
		BookingSubmission,
		BookingEdit,
		BookingRepetition,
		RoomAddition,
		RoomEdit,
		RoomLink,
		...resources.decisions
	],
	views: [BookingDetail, ...resources.views],
	projections: [BookingIndex, DirectoryIndex, ...resources.projections],
	queries: [
		BookingList,
		BookingPage,
		BookingPageWithoutWait,
		BookingCount,
		BookingTally,
		BookingLastPage,
		BookingRecord,
		BookingActions,
		BookingOptions,
		...resources.queries
	],
	policies: resources.policies,
	sagas: resources.sagas,
	rewrites: resources.rewrites,
	compactions: resources.compactions
}) {}

export class DemoApi extends Domain.Api('DemoApi', { model: Demo }) {}

export const DemoHandlers = Layer.mergeAll(
	BookingDetailLive,
	BookingIndexLive,
	DirectoryIndexLive,
	QueriesLive,
	resources.layer
).pipe(Layer.provide(PeopleLive));

const DAY = 24 * 3_600_000;

type Actor = Pick<Person, 'id' | 'name'>;

const eventsOf = (booking: Booking, requester: Actor, by: Actor, until: number) => {
	const as = (status: Booking['status'], revision: number) => ({ ...booking, status, revision });
	return [
		new BookingSubmitted({ booking: as('requested', 1), by: requester }),
		...{
			requested: [],
			confirmed: [new BookingConfirmed({ booking: as('confirmed', 2), by })],
			declined: [
				new BookingDeclined({
					booking: as('declined', 2),
					by,
					message: 'The room is closed for repairs that day.'
				})
			],
			canceled: [
				new BookingConfirmed({ booking: as('confirmed', 2), by }),
				new BookingCanceled({ booking: as('canceled', 3), by: requester })
			]
		}[booking.status]
	].map((event, step) => ({
		event,
		at: DateTime.makeUnsafe(Math.min(booking.start - 60 * DAY + step * (DAY / 4), until))
	}));
};

export const bookingHistory = (
	{ bookings, persons }: Pick<FixtureSet, 'bookings' | 'persons'>,
	until = Infinity
) => {
	const actors = persons.map(({ id, name }) => ({ id, name }));
	const nobody = { id: '', name: '' };
	return Map.groupBy(
		bookings.flatMap((booking, index) =>
			eventsOf(
				booking,
				actors.find(({ id }) => id === booking.personId) ?? nobody,
				actors[(index * 7) % actors.length] ?? nobody,
				until
			)
		),
		({ event }) => event.booking.roomId
	);
};

export const load = (set: FixtureSet, until = Infinity) =>
	Effect.gen(function* () {
		const [calendars, counter, claims, known, rooms, repairs, parts, locations, teams, persons] =
			yield* Effect.all([
				RoomCalendar,
				CodeCounter,
				CodeClaim,
				BookingCodes,
				RoomRecord,
				RepairRecord,
				PartRecord,
				LocationRecord,
				TeamRecord,
				PersonRecord
			]);
		const once = { commandId: 'seed' };
		const together = { concurrency: 'unbounded' } as const;
		const { id = '', name = '' } = set.persons[0] ?? {};
		const founder = { id, name };
		const directory = yield* Effect.all(
			[
				...set.rooms.map((room) =>
					rooms.import(room.id, [new RoomAdded({ room, by: founder })], once)
				),
				...set.teams.map((team) => teams.import(team.id, [new TeamAdded({ team })], once)),
				...set.persons.map((person) =>
					persons.import(person.id, [new PersonAdded({ person })], once)
				)
			],
			together
		);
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
			together
		);
		const stored = yield* Effect.forEach(
			set.parts,
			(record) => {
				const by = founder;
				const former = set.formerParts.find(({ id }) => id === record.id) ?? record;
				const created = new PartRecord.Created({
					record: { ...former, revision: 1, archived: false },
					by
				});
				const next = record.archived ? PartRecord.Archived : PartRecord.Updated;
				const later = record.revision > 1 ? [new next({ record, by })] : [];
				return parts.import(record.id, [created, ...later], once);
			},
			together
		);
		const placed = yield* Effect.forEach(
			set.locations,
			(record) =>
				locations.import(record.id, [new LocationRecord.Created({ record, by: founder })], once),
			together
		);
		const numbers = set.bookings.flatMap(({ code }) => numberIn(code) ?? []);
		yield* counter.import(
			EVERY_NUMBER,
			[new NumbersImported(counted({ next: 1, ahead: [] }, numbers))],
			once
		);
		yield* Effect.forEach(
			set.bookings.filter(({ code }) => numberIn(code) === undefined),
			({ code }) => claims.import(code, [new CodeClaimed()], once),
			together
		);
		yield* Effect.forEach(
			Map.groupBy(set.bookings, ({ id }) => shardOf(id)),
			([shard, bookings]) =>
				known.import(
					shard,
					[
						new CodesImported({
							codes: Object.fromEntries(bookings.map(({ id, code }) => [id, code]))
						})
					],
					once
				),
			together
		);
		const booked = yield* Effect.forEach(
			bookingHistory(set, until),
			([roomId, events]) => calendars.import(roomId, events, once),
			together
		);
		return { directory, reported, stored, placed, booked };
	});

export const seed = (set: FixtureSet) =>
	Effect.gen(function* () {
		const { directory, reported, stored, placed, booked } = yield* load(set);
		yield* Effect.forEach(directory, (receipt) => DirectoryIndex.caughtUp(receipt));
		yield* Effect.forEach(directory, (receipt) => Rooms.projection.caughtUp(receipt));
		yield* Effect.forEach(reported, (receipt) => Repairs.projection.caughtUp(receipt));
		yield* Effect.forEach(stored, (receipt) => Parts.projection.caughtUp(receipt));
		yield* Effect.forEach(placed, (receipt) => Locations.projection.caughtUp(receipt));
		const details = yield* BookingDetail;
		yield* Effect.forEach(
			booked,
			Effect.fnUntraced(function* (receipt) {
				yield* BookingIndex.caughtUp(receipt);
				yield* Effect.forEach(receipt.events, ({ booking }, index) =>
					details.get(booking.id, { atLeast: { stream: receipt.stream, version: index + 1 } })
				);
			}),
			{ concurrency: 'unbounded' }
		);
	});

export const hostDemo = <Host, HostError, HostNeeds, StoreError, StoreNeeds>(
	host: Layer.Layer<Host, HostError, HostNeeds>,
	store: Layer.Layer<RecordStore, StoreError, StoreNeeds>
) =>
	resources.guards.pipe(
		Layer.provideMerge(Demo.layer(DemoHandlers)),
		Layer.provide(host),
		Layer.provideMerge(GuardsLive),
		Layer.provideMerge(Layer.mergeAll(Tables.layer, BookingIndexGate.layer, Sessions.layer)),
		Layer.provide(store)
	);

export const layerDemo = (
	set: FixtureSet,
	store: Layer.Layer<RecordStore> = RecordStore.layerMemory
) => Layer.effectDiscard(seed(set)).pipe(Layer.provideMerge(hostDemo(Domain.InMemory, store)));
