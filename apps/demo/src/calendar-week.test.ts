import * as Cause from 'effect/Cause';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as FetchHttpClient from 'effect/http/FetchHttpClient';
import * as Layer from 'effect/Layer';
import type * as Scope from 'effect/Scope';
import * as Struct from 'effect/Struct';
import { Query } from 'effect/ui';
import { expect, test } from 'vitest';
import { Caller, queriesOf } from '#repo/ui';
import { weeksOf } from '#repo/ui/internal';
import { actAs } from './acting.ts';
import { Bookings } from './bookings/Bookings.ts';
import { bookings, BookingSource } from './bookings/reads.ts';
import { DemoApi } from './demo.ts';
import { generateFixtures, type TeamBooking } from './fixtures.ts';
import type { Room } from './room.ts';
import { startDemo } from './testing/server.ts';
import { openShifts } from './testing/shifts.ts';
import { closed, forReception, Shifts, type Role } from './testing/yard.ts';

const shifts = queriesOf(Shifts);
const [weeks, shiftWeeks] = [weeksOf(Bookings), weeksOf(Shifts)];

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const MONDAY = Date.UTC(2027, 0, 4);
const WEEK = {
	from: MONDAY,
	to: MONDAY + 7 * DAY,
	beside: null as ReadonlyArray<string | null> | null
};

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

const asked = Layer.mergeAll(
	Query.layer(),
	Layer.succeed(Caller, {
		token: Effect.succeed(''),
		person: Effect.succeed(''),
		learning: (call) => call,
		isStored: Effect.succeed(true),
		whileSignedIn: (call) => call,
		followSignedIn: (changes) => changes
	})
);

const AROUND = {
	before: [-2 * HOUR, 0],
	'over the first edge': [-HOUR, HOUR],
	inside: [30 * HOUR, 31 * HOUR],
	'over the last edge': [7 * DAY - HOUR, 7 * DAY + HOUR],
	'the whole week and more': [-DAY, 8 * DAY],
	after: [7 * DAY, 7 * DAY + HOUR]
} as const;
const IN_WEEK = ['over the first edge', 'inside', 'over the last edge', 'the whole week and more'];
const around = Object.entries(AROUND).map(([id, [start, end]]) => ({
	id,
	start: MONDAY + start,
	end: MONDAY + end
}));

const { set } = Effect.runSync(generateFixtures(MONDAY, 1000));
const [template] = set.bookings as readonly [TeamBooking];
const [room, otherRoom] = set.rooms as readonly [Room, Room];
type Place = Pick<TeamBooking, 'id' | 'start' | 'end'> & Partial<TeamBooking>;
const bookingAt = (place: Place): TeamBooking => ({
	...template,
	code: `BK-${place.id}`,
	status: 'requested',
	revision: 1,
	...place
});

const inDemo = Effect.fn(function* (
	places: readonly Place[],
	changed: (source: typeof bookings.Source.Service) => typeof bookings.Source.Service = (source) =>
		source
) {
	const { url } = yield* startDemo({
		...set,
		bookings: places.map(bookingAt).toSorted((a, b) => a.start - b.start)
	});
	const source = BookingSource.pipe(
		Layer.provide(DemoApi.layerClientHttp(url)),
		Layer.provide([FetchHttpClient.layer, actAs('1')])
	);
	const services = yield* Layer.build(
		weeks.layer.pipe(
			Layer.provide(Layer.effect(bookings.Source, Effect.map(bookings.Source, changed))),
			Layer.provide(source),
			Layer.provideMerge(asked)
		)
	);
	return (week: Partial<typeof WEEK> = {}) =>
		Effect.provide(weeks.ReadWeek.get({ ...WEEK, ...week }), services);
});

const inOwn = Effect.fn(function* (places: ReadonlyArray<Omit<Place, 'status'>>) {
	const { client, sourcesFor } = yield* openShifts;
	yield* client.CreateBay({ id: 'north', name: 'North', width: 4 });
	for (const { id, start, end } of places) {
		const shift = {
			id,
			task: id,
			clientIds: [],
			bayId: 'north',
			start,
			end,
			state: 'agreed',
			cover: 'found'
		} as const;
		const { commits } = yield* client.CreateShift(shift);
		yield* client.ShiftDetails({ id }, { atLeast: commits });
	}
	const services = yield* Layer.build(
		shiftWeeks.layer.pipe(Layer.provide(sourcesFor('office')), Layer.provideMerge(asked))
	);
	return () => Effect.provide(shiftWeeks.ReadWeek.get(WEEK), services);
});

const idsIn = ({
	entries
}: {
	readonly entries: ReadonlyArray<{ readonly record: { readonly id: string } }>;
}) => entries.map(({ record }) => record.id).toSorted();

test('a week of the demo holds each booking that touches it, and none beside it', () =>
	run(
		Effect.gen(function* () {
			const read = yield* inDemo(around);
			const week = yield* read();
			expect(idsIn(week)).toEqual(IN_WEEK.toSorted());
			expect(week.more).toBe(false);
		})
	));

test('a week of a generated resource holds each record that touches it, without a filter in its list', () =>
	run(
		Effect.gen(function* () {
			const read = yield* inOwn(around);
			expect(idsIn(yield* read())).toEqual(IN_WEEK.toSorted());
		})
	));

test('a week leaves out the statuses that the calendar does not name', () =>
	run(
		Effect.gen(function* () {
			const at = { start: MONDAY, end: MONDAY + HOUR };
			const read = yield* inDemo([
				{ ...at, id: 'asked', status: 'requested' },
				{ ...at, id: 'agreed', status: 'confirmed', roomId: '2' },
				{ ...at, id: 'gone', status: 'canceled', roomId: '3' },
				{ ...at, id: 'refused', status: 'declined', roomId: '4' }
			]);
			expect(idsIn(yield* read())).toEqual(['agreed', 'asked']);
		})
	));

test('a week ends at 1,000 records and says that more follow, and one room of it is whole', () =>
	run(
		Effect.gen(function* () {
			const many = Array.from({ length: 1001 }, (_, index) => ({
				id: `${index}`,
				start: MONDAY + index * 60_000,
				end: MONDAY + index * 60_000 + HOUR,
				roomId: index % 20 === 0 ? otherRoom.id : room.id
			}));
			const read = yield* inDemo(many);
			const whole = yield* read();
			expect(whole.more).toBe(true);
			expect(whole.entries).toHaveLength(1000);
			const one = yield* read({ beside: [otherRoom.id] });
			expect(one.more).toBe(false);
			expect(one.entries).toHaveLength(51);
		})
	));

test.each(['start', 'end', 'status'] as const)(
	'a source that ignores the filter %s gets its name in the message',
	(field) =>
		run(
			Effect.gen(function* () {
				const [hour, day] = [MONDAY + HOUR, MONDAY + 20 * DAY];
				const strays: Record<typeof field, Place> = {
					start: { id: 'late', start: day, end: day + HOUR },
					end: { id: 'early', start: MONDAY - 2 * HOUR, end: MONDAY - HOUR },
					status: { id: 'gone', start: hour, end: hour + HOUR, status: 'canceled' }
				};
				const read = yield* inDemo([strays[field]], (source) => ({
					...source,
					list: ({ filters, ...listing }, after) =>
						source.list({ ...listing, filters: Struct.omit(filters, [field]) }, after)
				}));
				const failed = yield* Effect.exit(read());
				expect(Exit.isFailure(failed) && Cause.pretty(failed.cause)).toContain(
					`The source of Bookings ignores the filter ${field}`
				);
			})
		)
);

test('a time that a rule can hide from a person is no question they may ask', () =>
	run(
		Effect.gen(function* () {
			closed.shift = { start: forReception };
			yield* Effect.addFinalizer(() => Effect.sync(() => void (closed.shift = {})));
			const { sourcesFor } = yield* openShifts;
			const read = (role: Role) =>
				Effect.flatMap(
					Layer.build(
						shiftWeeks.layer.pipe(Layer.provide(sourcesFor(role)), Layer.provideMerge(asked))
					),
					(services) => Effect.exit(Effect.provide(shiftWeeks.ReadWeek.get(WEEK), services))
				);
			expect(yield* read('office')).toMatchObject({ value: { entries: [], more: false } });
			const refused = yield* read('reception');
			expect(Exit.isFailure(refused) && Cause.pretty(refused.cause)).toContain('start');
		})
	));

test('a choice carries the note of its record, and none when a rule hides what the note tells', () =>
	run(
		Effect.gen(function* () {
			closed.bay = { width: forReception };
			yield* Effect.addFinalizer(() => Effect.sync(() => void (closed.bay = {})));
			const { client, sourcesFor } = yield* openShifts;
			const { commits } = yield* client.CreateBay({ id: 'north', name: 'North', width: 4 });
			yield* client.BayDetails({ id: 'north' }, { atLeast: commits });
			const baysFor = (role: Role) =>
				Effect.flatMap(Layer.build(sourcesFor(role)), (services) =>
					Effect.provide(
						Effect.flatMap(shifts.Source, ({ choices }) =>
							choices('bayId', { search: '', values: {} })
						),
						services
					)
				);
			expect((yield* baysFor('office')).entries).toEqual([
				{ id: 'north', label: 'North', note: '4 m wide' }
			]);
			expect((yield* baysFor('reception')).entries).toEqual([{ id: 'north', label: 'North' }]);
		})
	));
