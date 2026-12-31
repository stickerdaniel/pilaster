import * as Effect from 'effect/Effect';
import type * as Scope from 'effect/Scope';
import { expect, test } from 'vitest';
import * as Admin from '#repo/core/internal';
import { openRooms, type OpenHall } from './testing/hall.ts';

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
