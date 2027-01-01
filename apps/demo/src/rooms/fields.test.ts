import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { expect, test } from 'vitest';
import { screenOf } from '#repo/core/internal';
import { DemoAdmin } from '../admin.ts';
import { personWith } from '../ChoosePerson.ts';
import { generateFixtures } from '../fixtures.ts';
import { RoomAdded } from '../room.ts';
import { button, surface, visit } from '../testing/app.ts';
import { startDemo } from '../testing/server.ts';
import { Rooms } from './Rooms.ts';

const { set } = Effect.runSync(generateFixtures(Date.UTC(2027, 0, 4, 12), 1000));
const few = { ...set, bookings: [], repairs: [], quotes: [] };

const [studio] = set.rooms;
if (!studio) throw new Error('no room');

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

type Session = Effect.Success<ReturnType<typeof visit>>;

const input = (name: string) => HtmlLocator.label(name);
const shown = (text: string) => Locator.text(text);
const inForm = (text: string) => Locator.inside(surface, shown(text));
const alert = HtmlLocator.role('alert');
const SHORTEST = 'The shortest booking cannot be longer than the longest one.';
const BOTH_TIMES = 'Enter both times, or leave both empty.';

const opened = Effect.gen(function* () {
	const { url, client } = yield* startDemo(few);
	const session = yield* visit(url, { url: `/rooms/${studio.id}/edit`, measured: true });
	yield* session.answered;
	return {
		client,
		session,
		save: Effect.andThen(session.click(button('Save')), session.answered),
		stored: Effect.map(client.RoomDetails({ id: studio.id }), (found) => found?.record)
	};
});

const pick = (session: Session, field: string, option: string) =>
	Effect.andThen(
		session.click(HtmlLocator.role('combobox', { name: field })),
		session.click(HtmlLocator.role('option', { name: option }))
	);

const fieldsWith = ({ root }: Session, text: string) =>
	root
		.all(Locator.inside(surface, Locator.attr('data-slot', 'field')))
		.map(Locator.textOf)
		.filter((field) => field.includes(text));

test('a room has its type in the words of the choice in list, filter, form, page and history', () =>
	run(
		Effect.gen(function* () {
			const { session, save, stored } = yield* opened;
			yield* session
				.expect(HtmlLocator.role('combobox', { name: 'Type' }))
				.toHaveText('Photo studio');
			yield* pick(session, 'Type', 'Test lab');
			yield* session.expect(inForm('Was Photo studio')).toExist();
			yield* save;
			expect(yield* stored).toMatchObject({ type: 'lab' });
			yield* session.expect(shown('Type Photo studio →changed to Test lab')).toExist();
			yield* session.expect(shown('Test lab')).toExist();
			yield* session.follow('/rooms');
			yield* session.answered;
			expect(session.rows().find((row) => row.startsWith(studio.name))).toContain('Test lab');
			yield* session.click(button('All types'));
			yield* session.answered;
			yield* session.click(HtmlLocator.role('option', { name: 'Photo studio' }));
			yield* session.answered;
			expect(session.history.current().url).toBe('/rooms?type=studio');
			expect(session.rows()).toHaveLength(
				set.rooms.filter(({ type }) => type === 'studio').length - 1
			);
		})
	));

test('the description of a screen has the labels of a choice', () => {
	const screens = [Rooms.create, Rooms.update, 'list', 'detail'] as const;
	const labels = screens.map((on) => {
		const screen = screenOf(DemoAdmin, Rooms, { on, person: personWith('1'), values: studio });
		return screen._tag === 'Screen' && screen.fields.find(({ id }) => id === 'type')?.labels;
	});
	const type = {
		studio: 'Photo studio',
		workshop: 'Workshop',
		meeting: 'Meeting room',
		lab: 'Test lab'
	};
	expect(labels).toEqual([type, type, type, type]);
});

test('a length is typed in the ways people write it, and reads the same in list, page and history', () =>
	run(
		Effect.gen(function* () {
			const { session, save, stored } = yield* opened;
			const longest = input('Longest booking');
			yield* session.expect(longest).toHaveValue('3 h');
			yield* session.expect(inForm('= 3 h')).toBeAbsent();
			for (const typed of ['90', '1:30', '1h 30m']) {
				yield* session.type(longest, typed);
				yield* session.expect(inForm('= 1 h 30 min')).toExist();
			}
			yield* session.type(longest, 'soon');
			expect(fieldsWith(session, '= ')).toEqual([]);
			yield* save;
			yield* session.expect(alert).toHaveText('Enter a length of time such as 1 h 30 min.');
			yield* session.type(longest, '1h 30m');
			yield* save;
			expect(yield* stored).toMatchObject({ longestBooking: 90 });
			yield* session.expect(shown('Longest booking 3 h →changed to 1 h 30 min')).toExist();
			yield* session.expect(shown('1 h 30 min')).toExist();
			yield* session.follow('/rooms');
			yield* session.answered;
			expect(session.rows().find((row) => row.startsWith(studio.name))).toContain('1 h 30 min');
		})
	));

test('a length may be negative where the schema allows it, and nowhere else', () =>
	run(
		Effect.gen(function* () {
			const { session, save, stored } = yield* opened;
			yield* session.type(input('Time before a booking'), '-15');
			yield* session.expect(inForm('= -15 min')).toExist();
			yield* session.type(input('Time between two bookings'), '-15');
			yield* save;
			yield* session.expect(alert).toHaveText('Enter a length from 0 min to 8 h.');
			yield* session.type(input('Time between two bookings'), '0');
			yield* save;
			expect(yield* stored).toMatchObject({ notice: -15, pause: 0 });
			yield* session
				.expect(shown('Time before a booking 1 h 30 min →changed to -15 min'))
				.toExist();
		})
	));

test('the slot length is set with the room and read-only from then on', () =>
	run(
		Effect.gen(function* () {
			const { client, session, stored } = yield* opened;
			yield* session.expect(input('Slot length')).toHaveValue('15 min');
			yield* session.expect(input('Slot length')).toHaveAttribute('readonly', '');
			yield* session.follow('/rooms/new');
			yield* session.answered;
			yield* session.type(input('Name'), 'Attic');
			yield* session.type(input('Capacity'), '2');
			yield* session.type(input('Slot length'), '30');
			yield* session.click(button('Create room'));
			yield* session.answered;
			const { entries } = yield* client.RoomPage({
				search: 'attic',
				filters: {},
				sort: { by: 'name', descending: false },
				take: 25,
				after: null
			});
			expect(entries).toMatchObject([{ record: { slot: 30 } }]);
			yield* client.ChangeRoom({ roomId: studio.id, changes: { slot: 30 } as object });
			expect(yield* stored).toMatchObject({ slot: 15 });
		})
	));

test('empty opening times read as open all day, and a time has no date and no zone', () =>
	run(
		Effect.gen(function* () {
			const { session, save, stored } = yield* opened;
			const [opens, closes] = [input('Opening time (optional)'), input('Closing time (optional)')];
			yield* session.expect(opens).toHaveAttribute('type', 'time');
			yield* session.expect(shown('Open all day')).toHaveCount(2);
			yield* session.type(opens, '09:00');
			yield* session.type(closes, '17:30');
			yield* save;
			expect(yield* stored).toMatchObject({ opensAt: '09:00', closesAt: '17:30' });
			yield* session.expect(shown('Opening time Open all day →changed to 9:00 AM')).toExist();
			yield* session.expect(shown('Closing time Open all day →changed to 5:30 PM')).toExist();
			yield* session.expect(shown('5:30 PM')).toExist();
		})
	));

test('a third decimal is refused with a sentence, and two go out as they were typed', () =>
	run(
		Effect.gen(function* () {
			const { session, save, stored } = yield* opened;
			const factor = input('Price factor');
			yield* session.expect(factor).toHaveValue('1.25');
			yield* session.type(factor, '1.255');
			yield* save;
			yield* session.expect(alert).toHaveText('Enter at most 2 decimals.');
			yield* session.expect(factor).toHaveValue('1.255');
			expect(yield* stored).toMatchObject({ priceFactor: 1.25 });
			yield* session.type(factor, '1.1');
			yield* save;
			expect(yield* stored).toMatchObject({ priceFactor: 1.1 });
			yield* session.expect(shown('Price factor 1.25 →changed to 1.10')).toExist();
		})
	));

test('a wrong pair is told at both inputs before the save, and a change of either clears it', () =>
	run(
		Effect.gen(function* () {
			const { session, save, stored } = yield* opened;
			const [shortest, longest] = [input('Shortest booking'), input('Longest booking')];
			for (const [corrected, value] of [
				[longest, '5 h'],
				[shortest, '1 h']
			] as const) {
				yield* session.type(shortest, '4 h');
				yield* session.type(longest, '3 h');
				yield* save;
				expect(session.inputs('ChangeRoom')).toEqual([]);
				expect(fieldsWith(session, SHORTEST)).toHaveLength(2);
				yield* session.expect(shortest).toHaveAttribute('aria-invalid', 'true');
				yield* session.expect(longest).toHaveAttribute('aria-invalid', 'true');
				yield* session.type(corrected, value);
				expect(fieldsWith(session, SHORTEST)).toEqual([]);
				yield* session.expect(shortest).toHaveAttribute('aria-invalid', false);
				yield* session.expect(longest).toHaveAttribute('aria-invalid', false);
			}
			const opens = input('Opening time (optional)');
			yield* session.type(opens, '09:00');
			yield* save;
			expect(fieldsWith(session, BOTH_TIMES)).toHaveLength(2);
			yield* session.type(opens, '');
			yield* save;
			expect(yield* stored).toMatchObject({ shortestBooking: 60, longestBooking: 180 });
		})
	));

test('the server refuses the same pairs and a location that nobody can choose', () =>
	run(
		Effect.gen(function* () {
			const { client, stored } = yield* opened;
			const change = (changes: object) =>
				Effect.flip(client.ChangeRoom({ roomId: studio.id, changes }));
			expect(yield* change({ shortestBooking: 240 })).toMatchObject({
				_tag: 'RecordUnfit',
				problems: [{ fields: ['shortestBooking', 'longestBooking'], text: SHORTEST }]
			});
			expect(yield* change({ opensAt: '18:00', closesAt: '09:00' })).toMatchObject({
				_tag: 'RecordUnfit',
				problems: [
					{ fields: ['opensAt', 'closesAt'], text: 'The room has to open before it closes.' }
				]
			});
			for (const id of ['nowhere', ''])
				expect(yield* change({ locationId: id })).toMatchObject({
					_tag: 'ReferenceRefused',
					chosen: [{ field: 'locationId', id }]
				});
			const added = { roomId: 'attic', name: 'Attic', capacity: 2, icom: false, rate: null };
			expect(
				yield* Effect.flip(client.AddRoom({ ...added, notes: '', longestBooking: 10 }))
			).toMatchObject({ _tag: 'RecordUnfit' });
			expect(
				yield* Effect.flip(client.AddRoom({ ...added, notes: '', locationId: '' }))
			).toMatchObject({ _tag: 'ReferenceRefused' });
			expect(yield* stored).toEqual(studio);
		})
	));

const STORED = {
	_tag: 'RoomAdded',
	room: {
		id: 'attic',
		name: 'Attic',
		title: { en: 'Photo studio', de: 'Fotostudio' },
		capacity: 4,
		icom: false,
		rate: 6,
		description: { en: 'Under the *roof*.', de: '' },
		notes: '',
		status: 'open'
	},
	by: { id: '1', name: 'Arlo Ashdown' }
};

test('a room from before it had booking rules opens, is listed and can be saved', () =>
	run(
		Effect.gen(function* () {
			const { room } = Schema.decodeUnknownSync(Schema.toCodecJson(RoomAdded))(STORED);
			const { url, client } = yield* startDemo({ ...few, rooms: [room] });
			const session = yield* visit(url, { url: '/rooms' });
			yield* session.answered;
			expect(session.rows()).toEqual([
				expect.stringMatching(/^Attic00 bookings in 7 days, .*, 04No6Meeting room1 dOpen/)
			]);
			yield* session.follow('/rooms/attic/edit');
			yield* session.answered;
			yield* session.type(input('Capacity'), '5');
			yield* session.click(button('Save'));
			yield* session.answered;
			yield* session.expect(shown('Attic saved')).toExist();
			expect((yield* client.RoomDetails({ id: 'attic' }))?.record).toEqual({
				...STORED.room,
				capacity: 5,
				type: 'meeting',
				craft: null,
				locationId: null,
				priceFactor: 1,
				equipment: { en: '', de: '' },
				bookable: true,
				shortestBooking: 15,
				longestBooking: 1440,
				slot: 15,
				notice: 0,
				pause: 0,
				opensAt: null,
				closesAt: null,
				needsConfirmation: false,
				confirmFrom: null
			});
		})
	));
