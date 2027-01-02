import { toToolkit } from '@alchemy.run/domain/Ai';
import * as Effect from 'effect/Effect';
import * as Schedule from 'effect/Schedule';
import * as Schema from 'effect/Schema';
import type * as Scope from 'effect/Scope';
import * as Stream from 'effect/Stream';
import { expect, test } from 'vitest';
import * as Admin from '#repo/core/internal';
import { HallApi, openRooms, type OpenHall } from './testing/hall.ts';
import { MayBorrow, Records } from './testing/workshop.ts';

const run = <A, E>(scenario: (hall: OpenHall) => Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(Effect.flatMap(openRooms(), scenario)));

type Client = OpenHall['ada']['client'];

const booking = {
	id: 'tea',
	title: 'Tea',
	buildingId: 'north',
	roomId: 'n1',
	otherIds: [],
	meals: []
} as const;

const refusal = <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.flip(effect);
const unfit = (field: string, id: string, follows: readonly string[] = [], sent = true) => ({
	_tag: 'ReferenceRefused',
	chosen: [{ field, id, unfit: { follows, sent } }]
});
const named = (client: Client, field: string, follows?: Readonly<Record<string, string | null>>) =>
	Effect.map(
		client.BookingChoices({ field, search: '', ...(follows && { follows }) }),
		({ entries }) => entries.map(({ id }) => id)
	);
const closed = (client: Client, id: string) =>
	client.UpdateRoom({ id, revision: 1, changes: { state: 'closed' } });

test('a form offers the open rooms of the chosen building, and never one that this person may not see', () =>
	run(({ ada, gil }) =>
		Effect.gen(function* () {
			expect(yield* named(ada.client, 'roomId', { buildingId: 'north' })).toEqual([
				'n1',
				'n2',
				'n4'
			]);
			expect(yield* named(gil.client, 'roomId', { buildingId: 'north' })).toEqual(['n1', 'n2']);
			expect(yield* named(ada.client, 'spareId', {})).toEqual(['n1', 'n2', 'n4', 's1']);
			expect(yield* named(ada.client, 'meals.roomId', { buildingId: 'south' })).toEqual([
				's1',
				's2'
			]);
		})
	));

test('a filter offers every room, and a form without a building offers none', () =>
	run(({ ada }) =>
		Effect.gen(function* () {
			expect(yield* named(ada.client, 'roomId')).toHaveLength(6);
			expect(yield* named(ada.client, 'roomId', {})).toEqual([]);
			const asked = { search: '', values: { buildingId: 'north' } } as const;
			const all = yield* ada.bookings.choices('roomId', asked);
			const fitting = yield* ada.bookings.choices('roomId', { ...asked, fits: true });
			expect([all.entries.length, fitting.entries.length]).toEqual([6, 3]);
		})
	));

test('a question about one room tells whether the field can keep it', () =>
	run(({ ada, gil }) =>
		Effect.gen(function* () {
			const keeps = (chosen: string, stored: object = {}, person = ada) =>
				Effect.map(
					person.client.BookingChoices({
						field: 'roomId',
						search: '',
						follows: { buildingId: 'north', ...stored },
						chosen
					}),
					({ entries, complete }) => [complete, ...entries.map(({ id }) => id)]
				);
			expect(yield* keeps('n4')).toEqual([true, 'n4']);
			expect(yield* keeps('n4', {}, gil)).toEqual([true]);
			expect(yield* keeps('n3')).toEqual([true]);
			expect(yield* keeps('s1')).toEqual([true]);
			const { commits } = yield* ada.client.ArchiveRoom({ id: 'n1' });
			yield* ada.client.BookingChoices({ field: 'roomId', search: '' }, { atLeast: commits });
			expect(yield* keeps('n1')).toEqual([true]);
			expect(yield* keeps('n1', { id: 'fair' })).toEqual([true, 'n1']);
		})
	));

test('a name in follows that no field has is left out', () =>
	run(({ ada: { client } }) =>
		Effect.gen(function* () {
			const follows = JSON.parse('{ "buildingId": "north", "__proto__": {}, "constructor": 1 }');
			expect(yield* named(client, 'roomId', follows)).toEqual(['n1', 'n2', 'n4']);
		})
	));

test('a condition on a value that a person may not see offers nothing and accepts nothing', () =>
	run(({ ada, gil }) =>
		Effect.gen(function* () {
			expect(yield* named(ada.client, 'quietId', {})).toEqual(['n1', 'n3', 'n4', 's1', 's2']);
			expect(yield* named(gil.client, 'quietId', {})).toEqual([]);
			for (const quietId of ['n1', 'n2'])
				expect(yield* refusal(gil.client.CreateBooking({ ...booking, quietId }))).toMatchObject(
					unfit('quietId', quietId)
				);
		})
	));

test('a save past the form is refused at the field of the record that does not fit', () =>
	run(({ ada: { client } }) =>
		Effect.gen(function* () {
			expect(yield* refusal(client.CreateBooking({ ...booking, roomId: 's1' }))).toMatchObject(
				unfit('roomId', 's1', ['buildingId'])
			);
			expect(yield* refusal(client.CreateBooking({ ...booking, roomId: 'n3' }))).toMatchObject(
				unfit('roomId', 'n3', ['buildingId'])
			);
			yield* client.CreateBooking(booking);
			expect(
				yield* refusal(client.UpdateBooking({ id: 'tea', revision: 1, changes: { spareId: 's2' } }))
			).toMatchObject(unfit('spareId', 's2'));
			expect(
				yield* refusal(
					client.UpdateBooking({
						id: 'tea',
						revision: 1,
						changes: { otherIds: { added: ['n1', 's2'], removed: [] } }
					})
				)
			).toMatchObject(unfit('otherIds', 's2'));
		})
	));

test('a stored room that closed meanwhile stays while nobody touches it', () =>
	run(({ ada: { client } }) =>
		Effect.gen(function* () {
			yield* client.CreateBooking({ ...booking, otherIds: ['s1'] });
			yield* closed(client, 'n1');
			yield* closed(client, 's1');
			const { reply } = yield* client.UpdateBooking({
				id: 'tea',
				revision: 1,
				changes: { title: 'Tea time', roomId: 'n1', otherIds: { added: ['n2'], removed: [] } }
			});
			expect(reply.changed).toEqual(['title', 'otherIds']);
		})
	));

test('another building needs its room in the same save', () =>
	run(({ ada: { client } }) =>
		Effect.gen(function* () {
			yield* client.CreateBooking(booking);
			const move = (changes: { readonly roomId?: string | null }) =>
				client.UpdateBooking({
					id: 'tea',
					revision: 1,
					changes: { buildingId: 'south', ...changes }
				});
			expect(yield* refusal(move({}))).toMatchObject(unfit('roomId', 'n1', ['buildingId'], false));
			expect(yield* refusal(move({ roomId: 'n1' }))).toMatchObject(
				unfit('roomId', 'n1', ['buildingId'])
			);
			const { reply } = yield* move({ roomId: 's1' });
			expect(reply.changed).toEqual(['buildingId', 'roomId']);
			const emptied = yield* client.UpdateBooking({
				id: 'tea',
				revision: 2,
				changes: { buildingId: 'north', roomId: null }
			});
			expect(emptied.reply.changed).toEqual(['buildingId', 'roomId']);
			yield* client.MoveBooking({ id: 'tea', buildingId: 'south' });
		})
	));

test('an own command is held to the same rule', () =>
	run(({ ada: { client } }) =>
		Effect.gen(function* () {
			yield* client.CreateBooking(booking);
			expect(yield* refusal(client.MoveBooking({ id: 'tea', buildingId: 'south' }))).toMatchObject(
				unfit('roomId', 'n1', ['buildingId'], false)
			);
			expect(yield* refusal(client.SeatBooking({ id: 'tea', roomId: 's1' }))).toMatchObject(
				unfit('roomId', 's1', ['buildingId'])
			);
			yield* client.SeatBooking({ id: 'tea', roomId: 'n2' });
		})
	));

test('a room in a part fits the building of its part', () =>
	run(({ ada: { client } }) =>
		Effect.gen(function* () {
			const lunch = { id: 'lunch', name: 'Lunch', buildingId: 'south', roomId: 's2' };
			expect(
				yield* refusal(client.CreateBooking({ ...booking, meals: [{ ...lunch, roomId: 'n1' }] }))
			).toMatchObject(unfit('meals.lunch.roomId', 'n1', ['meals.lunch.buildingId']));
			yield* client.CreateBooking({ ...booking, meals: [lunch] });
			const change = (after: Partial<typeof lunch>) =>
				client.UpdateBooking({
					id: 'tea',
					revision: 1,
					changes: { meals: Admin.partsChange([lunch], [{ ...lunch, ...after }]) }
				});
			expect(yield* refusal(change({ buildingId: 'north' }))).toMatchObject(
				unfit('meals.lunch.roomId', 's2', ['meals.lunch.buildingId'], false)
			);
			yield* change({ buildingId: 'north', roomId: 'n3' });
		})
	));

test('a link asks for its ends and its other fields', () =>
	run(({ ada: { client } }) =>
		Effect.gen(function* () {
			yield* client.CreateBooking(booking);
			const link = { bookingId: ['tea'], roomId: ['n1'], buildingId: 'north', doorId: 'n2' };
			expect(yield* refusal(client.AddKeyholder({ ...link, roomId: ['n1', 'n3'] }))).toMatchObject(
				unfit('roomId', 'n3')
			);
			expect(yield* refusal(client.AddKeyholder({ ...link, doorId: 's1' }))).toMatchObject(
				unfit('doorId', 's1', ['buildingId'])
			);
			yield* client.AddKeyholder(link);
			expect(
				yield* refusal(
					client.UpdateKeyholder({
						id: 'tea:n1',
						revision: 1,
						changes: { buildingId: 'south' }
					})
				)
			).toMatchObject(unfit('doorId', 'n2', ['buildingId'], false));
			yield* client.UpdateKeyholder({
				id: 'tea:n1',
				revision: 1,
				changes: { buildingId: 'south', doorId: 's1' }
			});
		})
	));

test('a record that does not exist and one that a person may not see are refused alike', () =>
	run(({ gil: { client } }) =>
		Effect.gen(function* () {
			const answers = yield* Effect.forEach(['n4', 'nowhere'], (roomId) =>
				Effect.map(refusal(client.CreateBooking({ ...booking, roomId })), (refused) => [
					JSON.stringify(refused).replaceAll(roomId, 'the room')
				])
			);
			expect(answers[0]).toEqual(answers[1]);
			expect(answers[0]?.[0]).toContain('ReferenceRefused');
		})
	));

test('a person who may write but not open a booking is not told its stored room', () =>
	run(({ ada, pia }) =>
		Effect.gen(function* () {
			yield* ada.client.CreateBooking(booking);
			const moved = pia.client.MoveBooking({ id: 'tea', buildingId: 'south' });
			expect(yield* refusal(moved)).toMatchObject(unfit('', '', ['buildingId'], false));
		})
	));

const ended = (client: Client, id: string) =>
	client.PilasterRunAnswer({ id }).pipe(
		Effect.repeat({
			until: ({ stands }) => stands._tag === 'Ended',
			schedule: Schedule.spaced('20 millis')
		})
	);

const talk = { id: 'talk', title: 'Talk', people: 10, roomId: 'n1', backId: null } as const;

test('a person who may only read the room changes the people while the room still fits', () =>
	run(({ ada, gil }) =>
		Effect.gen(function* () {
			yield* ada.client.CreateTalk(talk);
			const send = (changes: object, revision = 1) =>
				gil.client.UpdateTalk({ id: 'talk', revision, changes });
			expect(yield* refusal(send({ people: 60, roomId: 'n1' }))).toMatchObject(
				unfit('roomId', 'n1', ['people'])
			);
			expect(yield* refusal(send({ people: 12, roomId: 'n2' }))).toMatchObject({
				_tag: 'FieldClosed',
				field: 'roomId'
			});
			expect(yield* refusal(send({ title: 'Speech', roomId: 'n1' }))).toMatchObject({
				_tag: 'FieldClosed'
			});
			const { reply } = yield* send({ people: 12, roomId: 'n1' });
			expect(reply.changed).toEqual(['people']);
		})
	));

test('a guess at a room that a person may not see is refused alike, also when it is right', () =>
	run(({ ada, gil }) =>
		Effect.gen(function* () {
			yield* ada.client.CreateTalk({ ...talk, roomId: null, backId: 'n1' });
			const guess = (backId: string) =>
				refusal(
					gil.client.UpdateTalk({ id: 'talk', revision: 1, changes: { people: 12, backId } })
				);
			const right = yield* guess('n1');
			expect(right).toMatchObject({ _tag: 'FieldClosed', field: 'backId' });
			expect(yield* guess('n2')).toEqual(right);
		})
	));

test('a run on many leaves out each booking whose room does not fit the new building', () =>
	run(({ ada: { client } }) =>
		Effect.gen(function* () {
			yield* client.CreateBooking(booking);
			yield* client.CreateBooking({ ...booking, id: 'free', title: 'Free', roomId: null });
			yield* client.MoveBookingOnMany({
				id: 'south',
				chosen: { ids: ['tea', 'free'] },
				buildingId: 'south'
			});
			expect(yield* ended(client, 'south')).toMatchObject({
				done: 1,
				leftOut: [{ count: 1, text: 'Choose the room again, because it depends on the building.' }]
			});
		})
	));

test('an import leaves out the row whose room does not fit its building', () =>
	run(({ ada: { client } }) =>
		Effect.gen(function* () {
			const row = (line: number, title: string, roomId: string) => ({
				line,
				id: `row-${line}`,
				revision: null,
				met: [],
				values: { title, buildingId: 'north', roomId },
				cells: [title, 'North', roomId],
				reason: null
			});
			yield* client.BookingImport({
				id: 'import-rooms',
				file: 'bookings.csv',
				columns: ['Title', 'Building', 'Room'],
				rows: 2,
				parts: 1,
				existing: 'leaveOut'
			});
			yield* client.PilasterImportRows({
				id: 'import-rooms',
				part: 0,
				rows: [row(1, 'Tea', 'n1'), row(2, 'Dance', 's1')]
			});
			expect(yield* ended(client, 'import-rooms')).toMatchObject({
				done: 1,
				leftOut: [
					{
						count: 1,
						text: 'Room: The record named here does not fit the building. Choose a room of this building.'
					}
				]
			});
		})
	));

test('an import takes a stored talk with more people in the room that its row names', () =>
	run(({ ada: { client } }) =>
		Effect.gen(function* () {
			const { commits } = yield* client.CreateTalk(talk);
			yield* client.TalkCount({ search: '', filters: {} }, { atLeast: commits });
			const checked = (how: object) =>
				Effect.map(
					client.PilasterImportCheck({
						of: 'Talks',
						rows: [{ line: 1, id: 'talk', own: 'row-1', names: {}, unread: [], ...how } as never]
					}),
					([row]) => ({ values: row?.values, reason: row?.reason })
				);
			const named = (people: number) => ({ values: { title: 'Talk', people, roomId: 'n1' } });
			expect(yield* checked(named(12))).toMatchObject({
				values: { people: 12, roomId: 'n1' },
				reason: null
			});
			expect((yield* checked(named(10))).values).toEqual({});
			expect((yield* checked(named(60))).reason).toMatch(/does not fit the people/);
			const called = { values: { people: 12 }, names: { roomId: 'N1' } };
			expect(yield* checked(called)).toMatchObject({
				values: { people: 12, roomId: 'n1' },
				reason: null
			});
			expect((yield* checked({ values: { people: 12 } })).reason).toMatch(/Choose the room again/);
		})
	));

test('an import stores more people of a talk, also by a person who may only read its room', () =>
	run(({ ada, gil }) =>
		Effect.gen(function* () {
			const { commits } = yield* ada.client.CreateTalk(talk);
			yield* ada.client.TalkCount({ search: '', filters: {} }, { atLeast: commits });
			for (const [{ client }, people] of [
				[ada, 12],
				[gil, 14]
			] as const) {
				const file = [{ line: 1, id: 'talk', own: 'row-1', names: {}, unread: [] }];
				const [checked] = yield* client.PilasterImportCheck({
					of: 'Talks',
					rows: file.map((row) => ({ ...row, values: { title: 'Talk', people, roomId: 'n1' } }))
				});
				if (!checked) throw new Error('The server left the row out');
				const id = `import-${people}`;
				yield* client.TalkImport({
					id,
					file: 'talks.csv',
					columns: ['Title', 'People', 'Room'],
					rows: 1,
					parts: 1,
					existing: 'change'
				});
				const { line, revision, met, values, reason } = checked;
				const cells = ['Talk', `${people}`, 'N1'];
				const row = { line, id: checked.id, revision, met, values, cells, reason };
				yield* client.PilasterImportRows({ id, part: 0, rows: [row] });
				expect(yield* ended(client, id)).toMatchObject({ done: 1, leftOut: [] });
				const found = yield* ada.client.TalkDetails({ id: 'talk' });
				expect(found?.record).toMatchObject({ people, roomId: 'n1' });
			}
		})
	));

test('an agent reads how to ask for the fitting rooms and is refused like its person', () =>
	run(({ context }) =>
		Effect.gen(function* () {
			const { toolkit, layer } = toToolkit(HallApi, {
				expose: ['CreateBooking', 'BookingChoices'],
				headers: Effect.succeed({ person: 'ada' })
			});
			const told = Object.values(toolkit.tools).map(({ description }) => description);
			expect(told.join(' ')).toContain('For roomId with buildingId, spareId, quietId, otherIds');
			const made = Effect.gen(function* () {
				const { handle } = yield* toolkit;
				const input = { ...booking, roomId: 's1' };
				const answers = yield* handle('HallApi_CreateBooking_send', { input } as never);
				return JSON.stringify(yield* Stream.runCollect(answers));
			}).pipe(Effect.provide(layer), Effect.provide(context));
			expect(yield* made).toMatch(/ReferenceRefused.*roomId.*s1/);
		})
	));

const Desk = Schema.Struct({ id: Schema.String, name: Schema.String });
class DeskRecord extends Records.Aggregate('Desk', { schema: Desk, right: MayBorrow }) {}
const deskId = Schema.String.pipe(Admin.refersTo(() => DeskRecord.schema));
const Seat = Schema.Struct({
	id: Schema.String,
	floor: Schema.String,
	deskId,
	otherId: deskId,
	deskIds: Schema.Array(deskId)
});
const where = () => ({});

test.each([
	['floor', { floor: { where } }, 'refers to no other record'],
	['deskId', { deskId: {} }, 'without where'],
	['deskId', { deskId: undefined }, 'without where'],
	['constructor', { constructor: { where } }, 'refers to no other record'],
	['deskId', { deskId: { where, follows: ['constructor'] } }, 'which follows constructor'],
	[
		'deskId',
		{ deskId: { where, follow: ['floor'] } },
		'with follow. It takes follows, has, where and because'
	],
	['deskId', { deskId: { where, because: ' ' } }, 'with an empty because'],
	['deskIds', { deskIds: { where, follows: ['floor'] } }, 'a list of references'],
	['deskId', { deskId: { where, follows: ['flor'] } }, 'which follows flor'],
	['deskId', { deskId: { where, follows: ['floor'] } }, 'floor has the rule hidden'],
	[
		'deskId',
		{ deskId: { where, follows: ['otherId'] }, otherId: { where, follows: ['deskId'] } },
		'follows itself through other fields'
	]
])('the start refuses an offer that nobody could keep: %s %j', (field, offers, reason) => {
	const declare = () =>
		Records.Aggregate('Seat', {
			schema: Seat,
			right: MayBorrow,
			access: { floor: { hidden: () => true } },
			offers: offers as never
		});
	expect(declare).toThrow(`offers of Seat has ${field}`);
	expect(declare).toThrow(reason);
});

test('the start refuses an offer of a link that follows one of its ends', () => {
	const deskId = Seat.fields.deskId;
	const declare = () =>
		Records.Link('Turn', {
			schema: Schema.Struct({ seatId: deskId, deskId, otherId: deskId }),
			between: ['seatId', 'deskId'],
			right: MayBorrow,
			offers: { otherId: { follows: ['seatId' as never], where: () => ({}) } }
		});
	expect(declare).toThrow('offers of Turn has otherId, which follows seatId, an end of the link.');
});
