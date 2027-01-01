import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Layer from 'effect/Layer';
import * as Schedule from 'effect/Schedule';
import * as Schema from 'effect/Schema';
import * as Scope from 'effect/Scope';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import * as Admin from '#repo/core/internal';
import { RecordStore } from './store.ts';
import { startPostgres } from './testing/postgres.ts';
import {
	carry,
	guardsLive,
	MayBorrow,
	MaySeeShelves,
	Records,
	type PersonId
} from './testing/workshop.ts';

const HOUR = 3_600_000;
const scope = Scope.makeUnsafe();
const run = <A, E>(effect: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.provideService(effect, Scope.Scope, scope));

let postgres: Effect.Success<typeof startPostgres>;
beforeAll(async () => {
	postgres = await run(startPostgres);
}, 120_000);
afterAll(() => run(Scope.close(scope, Exit.void)));

const STORES = {
	memory: Effect.succeed(RecordStore.layerMemory),
	Postgres: Effect.suspend(() => Effect.map(postgres.emptyDatabase, ({ store }) => store))
};
const KINDS = ['memory', 'Postgres'] satisfies ReadonlyArray<keyof typeof STORES>;

const right = MayBorrow;
const opensNoRecord = { list: MayBorrow, record: MaySeeShelves };
const listsNone = { list: MaySeeShelves, record: MayBorrow };
const hiddenFromGil = {
	hidden: ({ person }: { readonly person: { readonly id: string } }) => person.id === 'gil'
};
const secretsApart = ({ id }: { readonly id: string }) => (id === 'bo' ? { secret: false } : {});

const Room = Schema.Struct({
	id: Schema.String,
	state: Admin.Choice({ open: 'Open', closed: 'Closed' }),
	beds: Schema.Int
});
class RoomRecord extends Records.Aggregate('Room', {
	schema: Room,
	right
}) {}
const RoomId = Schema.String.pipe(Admin.refersTo(() => RoomRecord.schema));
const Person = Schema.Struct({ id: Schema.String, secret: Schema.Boolean });
class PersonRecord extends Records.Aggregate('Person', {
	schema: Person,
	right,
	sees: secretsApart
}) {}
const PersonIdOf = Schema.String.pipe(Admin.refersTo(() => PersonRecord.schema));
const Booking = Schema.Struct({
	id: Schema.String,
	roomId: RoomId,
	until: Schema.Int.annotate({ admin: { kind: 'dateTime' } }),
	secret: Schema.Boolean
});
class BookingRecord extends Records.Aggregate('Booking', {
	schema: Booking,
	right,
	sees: secretsApart,
	access: { until: hiddenFromGil }
}) {}
const Repair = Schema.Struct({ id: Schema.String, roomId: RoomId, secret: Schema.Boolean });
class RepairRecord extends Records.Aggregate('Repair', {
	schema: Repair,
	right,
	sees: secretsApart,
	access: { roomId: hiddenFromGil }
}) {}
const Key = Schema.Struct({ roomId: RoomId, personId: PersonIdOf });
class KeyRecord extends Records.Link('Key', {
	schema: Key,
	between: ['roomId', 'personId'],
	right
}) {}
const Shift = Schema.Struct({
	repairId: Schema.String.pipe(Admin.refersTo(() => RepairRecord.schema)),
	personId: PersonIdOf,
	roomId: RoomId
});
class ShiftRecord extends Records.Link('Shift', {
	schema: Shift,
	between: ['repairId', 'personId'],
	right
}) {}
const Folder = Schema.Struct({
	id: Schema.String,
	parentId: Schema.NullOr(
		Schema.String.pipe(Admin.refersTo((): Admin.RecordSchema => FolderRecord.schema))
	),
	done: Schema.Boolean
});
class FolderRecord extends Records.Aggregate('Folder', {
	schema: Folder,
	right
}) {}

const from = RoomRecord;
const bookings = { of: () => BookingRecord, through: 'roomId' } as const;
class Bookings extends Records.Filter('Bookings', {
	from,
	has: {
		booking: bookings,
		coming: { ...bookings, where: ({ now }) => ({ until: { gt: now } }) }
	},
	choices: {
		later: { title: 'Booked from now on', where: () => ({ coming: true }) },
		none: { title: 'Without a booking', where: () => ({ booking: false }) }
	}
}) {}
class Used extends Records.Filter('Used', {
	from,
	has: { booking: bookings, past: { ...bookings, where: () => ({ archived: true }) } },
	choices: {
		yes: { title: 'Used', where: () => ({ booking: true }) },
		never: { title: 'Never used', where: () => ({ booking: { not: true } }) },
		idle: { title: 'Idle', where: () => ({ OR: [{ state: 'closed' }, { booking: false }] }) },
		before: { title: 'Used before', where: () => ({ past: true }) }
	}
}) {}
class Repairs extends Records.Filter('Repairs', {
	from,
	has: { repair: { of: () => RepairRecord, through: 'roomId' } },
	choices: { any: { title: 'Any', where: () => ({ repair: true }) } }
}) {}
class Keys extends Records.Filter('Keys', {
	from,
	has: {
		key: { of: () => KeyRecord, through: 'roomId' },
		mine: {
			of: () => KeyRecord,
			through: 'roomId',
			where: ({ person }) => ({ personId: person.id })
		}
	},
	choices: {
		somebody: { title: 'Somebody has one', where: () => ({ key: true }) },
		mine: { title: 'You have one', where: () => ({ mine: true }) }
	}
}) {}
class Shifts extends Records.Filter('Shifts', {
	from,
	has: { shift: { of: () => ShiftRecord, through: 'roomId' } },
	choices: { any: { title: 'Any', where: () => ({ shift: true }) } }
}) {}
class Free extends Records.Lens('Free', {
	from,
	has: { booking: bookings },
	where: () => ({ state: 'open', booking: false }),
	filters: [Keys],
	waits: true
}) {}
class Vacant extends Records.Lens('Vacant', {
	from,
	has: { booking: bookings },
	where: () => ({ booking: false })
}) {}
class Inner extends Records.Filter('Inner', {
	from: FolderRecord,
	has: {
		folder: {
			of: () => FolderRecord,
			through: 'parentId',
			where: () => ({ done: false })
		}
	},
	choices: {
		open: { title: 'With open folders', where: () => ({ folder: true }) },
		none: { title: 'Without open folders', where: () => ({ folder: false }) }
	}
}) {}

class Rooms extends Records.Resource('Rooms', {
	from,
	right,
	title: 'id',
	sorts: ['id'],
	filters: ['state', Bookings, Used, Repairs, Keys, Shifts],
	lenses: [Free, Vacant],
	onMany: ['Archive'],
	exports: MayBorrow
}) {}
class AllPeople extends Records.Resource('AllPeople', {
	from: PersonRecord,
	right: opensNoRecord,
	title: 'id'
}) {}
class AllBookings extends Records.Resource('AllBookings', {
	from: BookingRecord,
	right: opensNoRecord,
	title: 'id'
}) {}
class AllRepairs extends Records.Resource('AllRepairs', {
	from: RepairRecord,
	right: listsNone,
	title: 'id'
}) {}
class AllKeys extends Records.Resource('AllKeys', { from: KeyRecord, right }) {}
class AllShifts extends Records.Resource('AllShifts', { from: ShiftRecord, right }) {}
class Folders extends Records.Resource('Folders', {
	from: FolderRecord,
	right,
	title: 'id',
	sorts: ['id'],
	filters: [Inner]
}) {}
const resources = Records.all(
	Rooms,
	AllPeople,
	AllBookings,
	AllRepairs,
	AllKeys,
	AllShifts,
	Folders
);
class Hotel extends Domain.Model('Hotel', resources) {}
class HotelApi extends Domain.Api('HotelApi', { model: Hotel }) {}

const openHotel = Effect.fn(function* (kind: keyof typeof STORES) {
	const store = yield* STORES[kind];
	const context = yield* Layer.build(
		resources.guards.pipe(
			Layer.provideMerge(Hotel.layer(resources.layer)),
			Layer.provide(Domain.InMemory),
			Layer.provideMerge(Layer.mergeAll(store, guardsLive))
		)
	);
	const as = (person: PersonId) =>
		HotelApi.clientInProcess.pipe(Effect.provide(carry(person)), Effect.provide(context));
	const [ada, bo, gil, pia] = yield* Effect.all([as('ada'), as('bo'), as('gil'), as('pia')]);
	return { ada, bo, gil, pia };
});
type Client = Effect.Success<ReturnType<typeof openHotel>>['ada'];
type Asked = Parameters<Client['RoomCount']>[0];
type Filters = Asked['filters'];

const sort = { by: 'id', descending: false } as const;
const asking = (filters: Filters, others: Partial<Asked> = {}): Asked => ({
	search: '',
	filters,
	...others
});
const roomsIn = (client: Client, filters: Filters, others: Partial<Asked> = {}) =>
	Effect.map(
		client.RoomPage({ ...asking(filters, others), sort, take: 25, after: null }),
		({ entries }) => entries.map(({ record }) => record.id)
	);

const settled = <A extends { readonly commits: readonly unknown[] }>(
	client: Client,
	sent: readonly A[]
) =>
	client.RoomCount(asking({}), {
		atLeast: sent.flatMap(({ commits }) => commits) as never
	});

const furnished = Effect.fn(function* (
	kind: keyof typeof STORES,
	rooms: Readonly<Record<string, 'open' | 'closed'>>
) {
	const hotel = yield* openHotel(kind);
	yield* settled(
		hotel.ada,
		yield* Effect.forEach(Object.entries(rooms), ([id, state]) =>
			hotel.ada.CreateRoom({ id, state, beds: 2 })
		)
	);
	const book = (id: string, roomId: string, secret = false, until = Date.now() + HOUR) =>
		hotel.ada.CreateBooking({ id, roomId, until, secret });
	return { ...hotel, book };
});

const filed = Effect.fn(function* (kind: keyof typeof STORES) {
	const hotel = yield* openHotel(kind);
	const { ada } = hotel;
	const sent = [
		yield* ada.CreateFolder({ id: 'home', parentId: null, done: true }),
		yield* ada.CreateFolder({ id: 'letters', parentId: 'home', done: false }),
		yield* ada.CreateFolder({ id: 'old', parentId: 'letters', done: false }),
		yield* ada.CreateFolder({ id: 'trips', parentId: 'home', done: true })
	];
	const atLeast = sent.flatMap(({ commits }) => commits);
	yield* ada.FolderCount({ search: '', filters: {} }, { atLeast });
	return hotel;
});

const eachOf = (client: Client, asked: Asked) =>
	({
		list: roomsIn(client, asked.filters, asked),
		count: client.RoomCount(asked),
		tally: client.RoomTally({ ...asked, by: null }),
		'last page': client.RoomLastPage({ ...asked, sort, take: 5 }),
		export: client.RoomExport({ ...asked, fields: ['id'], sort, after: null })
	}) satisfies Record<string, Effect.Effect<unknown, unknown>>;
const refusalsOf = (client: Client, asked: Asked) =>
	Effect.map(
		Effect.forEach(Object.entries(eachOf(client, asked)), ([query, answer]) =>
			Effect.map(Effect.flip(answer as Effect.Effect<unknown, unknown>), (failure) => [
				query,
				JSON.parse(JSON.stringify(failure)) as object
			])
		),
		(refusals) => Object.fromEntries(refusals) as Readonly<Record<string, object>>
	);
const eachRefuses = (refusal: object) =>
	Object.fromEntries(
		['list', 'count', 'tally', 'last page', 'export'].map((query) => [
			query,
			expect.objectContaining(refusal)
		])
	);
const unseen = (field: string) => eachRefuses({ _tag: 'FieldUnseen', field });

describe.each(KINDS)('a filter over other records in %s', (kind) => {
	test('a person finds the rooms with a booking still to come and those without one, in each answer', () =>
		run(
			Effect.gen(function* () {
				const { ada, book } = yield* furnished(kind, {
					attic: 'open',
					blue: 'open',
					cellar: 'closed',
					den: 'open',
					east: 'closed',
					far: 'closed',
					gate: 'closed',
					hall: 'closed'
				});
				const free = ['cellar', 'den', 'east', 'far', 'gate', 'hall'];
				const past = Date.now() - HOUR;
				yield* settled(ada, [
					yield* book('b1', 'attic'),
					yield* book('b2', 'attic', false, past),
					yield* book('b3', 'blue', false, past)
				]);
				const found = {
					later: ['attic'],
					none: free,
					'later or none': ['attic', ...free]
				};
				for (const [chosen, rooms] of Object.entries(found)) {
					const asked = asking({ Bookings: chosen.split(' or ') as Array<'later' | 'none'> });
					expect(yield* roomsIn(ada, asked.filters)).toEqual(rooms);
					expect(yield* ada.RoomCount(asked)).toBe(rooms.length);
					expect(yield* ada.RoomTally({ ...asked, by: null })).toMatchObject({
						count: rooms.length
					});
					const { rows } = yield* ada.RoomExport({ ...asked, fields: ['id'], sort, after: null });
					expect(rows.map(({ record }) => record['id'])).toEqual(rooms);
				}
				const lastOf = (Bookings: ReadonlyArray<'later' | 'none'>) =>
					ada.RoomLastPage({ ...asking({ Bookings }), sort, take: 5 });
				expect(yield* lastOf(['later'])).toBeNull();
				expect(yield* lastOf(['none'])).not.toBeNull();
				expect(yield* roomsIn(ada, { Bookings: ['none'], state: ['open'] })).toEqual(['den']);
			})
		));

	test('a room whose only booking is hidden from a person stands under "Without a booking", as its number in the row is 0', () =>
		run(
			Effect.gen(function* () {
				const { ada, bo, book } = yield* furnished(kind, { attic: 'open', blue: 'open' });
				yield* settled(ada, [yield* book('b1', 'attic', true), yield* book('b2', 'blue')]);
				const bookingsOf = (client: Client) =>
					Effect.map(
						client.BookingTally({
							...asking({}),
							filters: {},
							by: null,
							each: { through: 'roomId', ids: ['attic', 'blue'] }
						}),
						({ each = [] }) => each.map(({ now }) => now)
					);
				expect(yield* bookingsOf(bo)).toEqual([0, 1]);
				expect(yield* roomsIn(bo, { Bookings: ['none'] })).toEqual(['attic']);
				expect(yield* roomsIn(bo, { Bookings: ['later'] })).toEqual(['blue']);
				expect(yield* roomsIn(bo, {}, { lens: 'Free' })).toEqual(['attic']);
				expect(yield* bookingsOf(ada)).toEqual([1, 1]);
				expect(yield* roomsIn(ada, { Bookings: ['none'] })).toEqual([]);
			})
		));

	test('an archived booking counts when the condition names it', () =>
		run(
			Effect.gen(function* () {
				const { ada, book } = yield* furnished(kind, { attic: 'open', blue: 'open' });
				yield* settled(ada, [yield* book('b1', 'attic'), yield* book('b2', 'blue')]);
				yield* settled(ada, [yield* ada.ArchiveBooking({ id: 'b1' })]);
				expect(yield* roomsIn(ada, { Used: ['before'] })).toEqual(['attic']);
				expect(yield* roomsIn(ada, { Used: ['yes'] })).toEqual(['blue']);
				expect(yield* roomsIn(ada, { Used: ['never'] })).toEqual(['attic']);
			})
		));

	test('a link counts only when its other side is in sight, and closes the filter for a person who may not open that side', () =>
		run(
			Effect.gen(function* () {
				const { ada, bo, pia } = yield* furnished(kind, { attic: 'open', blue: 'open' });
				yield* settled(ada, [
					yield* ada.CreatePerson({ id: 'cy', secret: true }),
					yield* ada.CreatePerson({ id: 'di', secret: false })
				]);
				yield* settled(ada, [
					yield* ada.AddKey({ roomId: ['attic'], personId: ['cy'] }),
					yield* ada.AddKey({ roomId: ['blue'], personId: ['di'] })
				]);
				const filters = { Keys: ['somebody'] } as const;
				expect(yield* roomsIn(ada, filters)).toEqual(['attic', 'blue']);
				expect(yield* roomsIn(bo, filters)).toEqual(['blue']);
				expect(yield* pia.KeyCount({ search: '', filters: {} })).toBeTypeOf('number');
				expect(yield* refusalsOf(pia, asking(filters))).toEqual(unseen('Keys'));
			})
		));

	test('a link that names the room in a third field counts only when both of its sides are in sight', () =>
		run(
			Effect.gen(function* () {
				const { ada, bo, pia } = yield* furnished(kind, {
					attic: 'open',
					blue: 'open',
					cellar: 'open'
				});
				yield* settled(ada, [
					yield* ada.CreatePerson({ id: 'cy', secret: true }),
					yield* ada.CreatePerson({ id: 'di', secret: false }),
					yield* ada.CreateRepair({ id: 'lamp', roomId: 'attic', secret: false }),
					yield* ada.CreateRepair({ id: 'safe', roomId: 'attic', secret: true })
				]);
				yield* settled(ada, [
					yield* ada.AddShift({ repairId: ['lamp'], personId: ['cy'], roomId: 'attic' }),
					yield* ada.AddShift({ repairId: ['safe'], personId: ['di'], roomId: 'blue' }),
					yield* ada.AddShift({ repairId: ['lamp'], personId: ['di'], roomId: 'cellar' })
				]);
				const filters = { Shifts: ['any'] } as const;
				expect(yield* roomsIn(ada, filters)).toEqual(['attic', 'blue', 'cellar']);
				expect(yield* roomsIn(bo, filters)).toEqual(['cellar']);
				expect(yield* refusalsOf(pia, asking(filters))).toEqual(unseen('Shifts'));
			})
		));

	test('a person finds the rooms that they take care of through a link', () =>
		run(
			Effect.gen(function* () {
				const { ada, bo } = yield* furnished(kind, { attic: 'open', blue: 'open' });
				yield* settled(ada, [
					yield* ada.CreatePerson({ id: 'ada', secret: false }),
					yield* ada.CreatePerson({ id: 'bo', secret: false })
				]);
				yield* settled(ada, [
					yield* ada.AddKey({ roomId: ['attic', 'blue'], personId: ['ada'] }),
					yield* ada.AddKey({ roomId: ['blue'], personId: ['bo'] })
				]);
				const filters = { Keys: ['mine'] } as const;
				expect(yield* roomsIn(ada, filters)).toEqual(['attic', 'blue']);
				expect(yield* roomsIn(bo, filters)).toEqual(['blue']);
				expect(yield* roomsIn(bo, filters, { lens: 'Free' })).toEqual(['blue']);
			})
		));

	test('a run on all rooms without a booking takes those that its person finds, and leaves the others', () =>
		run(
			Effect.gen(function* () {
				const { ada, bo, book } = yield* furnished(kind, {
					attic: 'open',
					blue: 'open',
					cellar: 'open'
				});
				yield* settled(ada, [yield* book('b1', 'attic'), yield* book('b2', 'blue', true)]);
				const chosen = asking({ Bookings: ['none'] });
				yield* bo.ArchiveRoomOnMany({ id: 'clear', chosen });
				const ended = yield* bo.PilasterRunAnswer({ id: 'clear' }).pipe(
					Effect.repeat({
						until: ({ stands }) => stands._tag === 'Ended',
						schedule: Schedule.spaced('20 millis')
					}),
					Effect.timeout('30 seconds')
				);
				expect(ended).toMatchObject({ stands: { how: 'done' }, done: 2, leftOut: [] });
				expect(yield* roomsIn(ada, { archived: [true] })).toEqual(['blue', 'cellar']);
				expect(yield* roomsIn(ada, {})).toEqual(['attic']);
			})
		));

	test('a folder finds the folders inside it, and the two stay apart', () =>
		run(
			Effect.gen(function* () {
				const { ada } = yield* filed(kind);
				const foldersIn = (Inner: ReadonlyArray<'open' | 'none'>) =>
					Effect.map(
						ada.FolderPage({ search: '', filters: { Inner }, sort, take: 25, after: null }),
						({ entries }) => entries.map(({ record }) => record.id)
					);
				expect(yield* foldersIn(['open'])).toEqual(['home', 'letters']);
				expect(yield* foldersIn(['none'])).toEqual(['old', 'trips']);
			})
		));

	test('a number in a row counts by a filter over another table', () =>
		run(
			Effect.gen(function* () {
				const { ada } = yield* filed(kind);
				const { each } = yield* ada.FolderTally({
					search: '',
					filters: { Inner: ['open'] },
					by: null,
					each: { through: 'parentId', ids: ['home', 'letters'] }
				});
				expect(each?.map(({ now }) => now)).toEqual([1, 0]);
			})
		));

	test('a closed room or one without a booking is found once', () =>
		run(
			Effect.gen(function* () {
				const { ada, book } = yield* furnished(kind, {
					attic: 'open',
					blue: 'closed',
					cellar: 'closed',
					den: 'open'
				});
				yield* settled(ada, [
					yield* book('b1', 'attic'),
					yield* book('b2', 'blue'),
					yield* book('b3', 'blue')
				]);
				expect(yield* roomsIn(ada, { Used: ['idle'] })).toEqual(['blue', 'cellar', 'den']);
				expect(yield* ada.RoomCount(asking({ Used: ['idle'] }))).toBe(3);
				expect(yield* roomsIn(ada, { Used: ['idle', 'yes'] })).toEqual([
					'attic',
					'blue',
					'cellar',
					'den'
				]);
			})
		));

	test('a booking that a person just saved counts in the next answer', () =>
		run(
			Effect.gen(function* () {
				const { ada, book } = yield* furnished(kind, { attic: 'open' });
				const asked = asking({ Bookings: ['none'] });
				for (let round = 0; round < 5; round += 1) {
					const { commits: atLeast } = yield* book(`b${round}`, 'attic');
					expect(yield* ada.RoomCount(asked, { atLeast })).toBe(0);
					const gone = yield* ada.ArchiveBooking({ id: `b${round}` });
					expect(
						yield* ada.RoomPage({ ...asked, sort, take: 5, after: null }, { atLeast: gone.commits })
					).toMatchObject({ entries: [{ record: { id: 'attic' } }] });
				}
			})
		));

	test('a person at the other end of a link counts in the next answer after their change', () =>
		run(
			Effect.gen(function* () {
				const { ada, bo } = yield* furnished(kind, { attic: 'open' });
				yield* settled(ada, [yield* ada.CreatePerson({ id: 'di', secret: true })]);
				yield* settled(ada, [yield* ada.AddKey({ roomId: ['attic'], personId: ['di'] })]);
				const asked = asking({ Keys: ['somebody'] });
				for (let revision = 1; revision <= 6; revision += 1) {
					const secret = revision % 2 === 0;
					const { commits: atLeast } = yield* ada.UpdatePerson({
						id: 'di',
						revision,
						changes: { secret }
					});
					expect(yield* bo.RoomCount(asked, { atLeast })).toBe(secret ? 0 : 1);
				}
			})
		));

	test('a lens with a condition over another table counts in the menu by the sight of the person', () =>
		run(
			Effect.gen(function* () {
				const { ada, bo, pia, book } = yield* furnished(kind, { attic: 'open', blue: 'open' });
				yield* settled(ada, [yield* book('b1', 'attic', true)]);
				const waiting = (client: Client) =>
					Effect.map(client.PilasterPulse({ desk: null, waiting: true }), (pulse) => pulse.waiting);
				const free = (count: number) => [{ resource: 'Rooms', lens: 'Free', count }];
				expect(yield* waiting(ada)).toEqual(free(1));
				expect(yield* waiting(bo)).toEqual(free(2));
				expect(yield* waiting(pia)).toEqual([]);
			})
		));
});

test('a person without the right to list or to open bookings has no such filter, and the server refuses its name', () =>
	run(
		Effect.gen(function* () {
			const { ada, pia } = yield* furnished('memory', { attic: 'open' });
			for (const [name, choice] of [
				['Bookings', 'none'],
				['Repairs', 'any']
			] as const) {
				const asked = asking({ [name]: [choice] });
				expect(yield* ada.RoomCount(asked)).toBeTypeOf('number');
				expect(yield* refusalsOf(pia, asked)).toEqual(unseen(name));
			}
			expect(yield* roomsIn(pia, {})).toEqual(['attic']);
		})
	));

test('a booking whose room may be hidden, or whose end may be, closes the filter', () =>
	run(
		Effect.gen(function* () {
			const { gil } = yield* furnished('memory', { attic: 'open' });
			expect(yield* roomsIn(gil, { Used: ['never'] })).toEqual(['attic']);
			expect(yield* refusalsOf(gil, asking({ Repairs: ['any'] }))).toEqual(unseen('Repairs'));
			expect(yield* refusalsOf(gil, asking({ Bookings: ['none'] }))).toEqual(unseen('Bookings'));
		})
	));

test('a person without the right to the bookings gets LensMissing for a lens that asks for them', () =>
	run(
		Effect.gen(function* () {
			const { ada, pia } = yield* furnished('memory', { attic: 'open' });
			for (const lens of ['Free', 'Vacant'] as const) {
				const asked = asking({}, { lens });
				expect(yield* roomsIn(ada, {}, asked)).toEqual(['attic']);
				expect(yield* refusalsOf(pia, asked)).toEqual(eachRefuses({ _tag: 'LensMissing', lens }));
			}
		})
	));

test('a condition that cannot be asked stops the start and says what to do', () => {
	const Cell = Schema.Struct({ id: Schema.String, size: Schema.Int });
	class CellRecord extends Records.Aggregate('Cell', {
		schema: Cell,
		right
	}) {}
	const CellId = Schema.String.pipe(Admin.refersTo(() => CellRecord.schema));
	const Lamp = Schema.Struct({
		id: Schema.String,
		cellId: CellId,
		watt: Schema.Int,
		spareIds: Schema.Array(CellId)
	});
	class LampRecord extends Records.Aggregate('Lamp', {
		schema: Lamp,
		right
	}) {}
	const Door = Schema.Struct({ id: Schema.String, cellId: CellId });
	class DoorRecord extends Records.Aggregate('Door', {
		schema: Door,
		right
	}) {}
	class Lamps extends Records.Resource('Lamps', { from: LampRecord, right, title: 'id' }) {}
	const start =
		(has: object, others: readonly unknown[] = [Lamps]) =>
		() => {
			const where = () => ({});
			const asking = { from: CellRecord, has, choices: { any: { title: 'Any', where } } };
			const Cells = Records.Resource('Cells', {
				from: CellRecord,
				right,
				title: 'id',
				filters: [Records.Filter('Asking', asking as never) as never]
			});
			const parts = Records.all(Cells, ...(others as ReadonlyArray<typeof Lamps>));
			const model = Domain.Model('Prison', parts);
			const serves = Domain.Api('PrisonApi', { model });
			Admin.Panel('Prison', { serves, resources: [Cells, ...others] } as never);
		};
	const lamp = { of: () => LampRecord, through: 'cellId' };
	expect(start({ lamp })).not.toThrow();
	const refusals = [
		[
			{ lamp: { ...lamp, through: 'watt' } },
			'The field watt of Lamp is no reference to the schema of Cell. Declare it with Admin.refersTo'
		],
		[
			{ booking: bookings },
			'The field roomId of Booking is no reference to the schema of Cell. Declare it with Admin.refersTo'
		],
		[
			{ lamp: { ...lamp, through: 'spareIds' } },
			'The field spareIds of Lamp holds a list of references, and a condition asks through a field with one reference'
		],
		[{ size: lamp }, 'Asking has a condition named size, as a field of Cell. Give it another name'],
		[
			{ archived: lamp },
			'Asking has a condition named archived, as a field of Cell. Give it another name'
		],
		[
			{ door: { of: () => DoorRecord, through: 'cellId' } },
			'The condition door of Asking asks Door, and no resource of the panel shows it, so nobody would have the right to it. Make a resource for it with Records.Resource'
		],
		[
			{ lamp: { ...lamp, has: {} } },
			'The condition lamp of Asking has no option has. It takes of, through, where'
		]
	] as const;
	for (const [has, refusal] of refusals) expect(start(has)).toThrow(refusal);
	expect(start({ lamp }, [])).toThrow(
		'A condition of Cells asks Lamps, which is no resource of the panel'
	);
});
