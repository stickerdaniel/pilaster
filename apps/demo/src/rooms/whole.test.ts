import * as Effect from 'effect/Effect';
import * as Struct from 'effect/Struct';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { afterEach, beforeAll, expect, test, vi } from 'vitest';
import * as Admin from '#repo/core';
import { ActingPerson, MayChangeRooms } from '../acting.ts';
import { Booking, ChangeBooking } from '../booking.ts';
import { Bookings, Edit } from '../bookings/Bookings.ts';
import { generateFixtures } from '../fixtures.ts';
import { AddRoom, ChangeRoom, CloseRoom, Room } from '../room.ts';
import type * as App from '../testing/app.ts';
import { startDemo } from '../testing/server.ts';
import { Rooms } from './Rooms.ts';

const { set } = Effect.runSync(generateFixtures(Date.UTC(2027, 0, 4, 12), 1000));
const few = { ...set, bookings: set.bookings.slice(0, 8) };
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const Whole = Admin.Action('Edit', {
	command: AddRoom,
	right: MayChangeRooms,
	on: Room,
	title: 'Edit',
	submit: 'Save',
	given: { roomId: 'id' },
	saves: ({ room }) => room
});
const Rewrite = Admin.Action('Close', {
	command: AddRoom,
	right: MayChangeRooms,
	on: Room,
	title: 'Rewrite',
	submit: 'Rewrite room',
	given: { roomId: 'id' }
});
const Close = Admin.Action('Shut', {
	command: CloseRoom,
	right: MayChangeRooms,
	on: Room,
	title: 'Shut',
	given: { roomId: 'id' }
});
const Change = Admin.Action('Change', {
	command: ChangeRoom,
	right: MayChangeRooms,
	on: Room,
	title: 'Change',
	given: { roomId: 'id' }
});
const Revise = Admin.Action('Edit', {
	command: ChangeBooking,
	right: ActingPerson,
	on: Booking,
	title: 'Edit',
	submit: 'Save',
	given: { bookingId: 'id', roomId: 'roomId' },
	refusals: Edit.refusals
});

let app: typeof App;
beforeAll(async () => {
	const calendars = Rooms.actions.filter(({ answer }) => answer);
	Object.assign(Rooms, { update: Whole, actions: [Rewrite, Change, Close, ...calendars] });
	Object.assign(Bookings, { update: Revise, access: { revision: { readOnly: () => true } } });
	app = await import('../testing/app.ts');
});

const { access } = Rooms;
afterEach(() => void Object.assign(Rooms, { access }));

const room = Struct.pick(set.rooms.find(({ id }) => id === '2') as Room, [
	'name',
	'capacity',
	'icom',
	'rate',
	'notes'
]);
const notes = HtmlLocator.label('Notes (optional)');
const alert = HtmlLocator.role('alert');
const name = HtmlLocator.label('Name');
const capacity = HtmlLocator.label('Capacity');
const intercom = HtmlLocator.role('checkbox', { name: 'Intercom' });
const setsRoom = (access: object) => void Object.assign(Rooms, { access });

interface Seen {
	readonly person: { readonly id: string };
	readonly values: Partial<Room>;
}

test('a command that takes the whole room gets the stored value of a locked field', () =>
	Effect.gen(function* () {
		Object.assign(Rooms, {
			access: { capacity: { readOnly: () => true }, rate: { readOnly: () => true } }
		});
		const { url } = yield* startDemo(few);
		const session = yield* app.visit(url, { person: '4', url: '/rooms/2/edit' });
		yield* session.answered;
		yield* session.type(notes, 'Mind your head.');
		yield* session.click(app.button('Save'));
		yield* session.answered;
		expect(session.inputs('AddRoom')).toEqual([{ roomId: '2', ...room, notes: 'Mind your head.' }]);
	}).pipe(Effect.scoped, Effect.runPromise));

test.each([
	['/rooms/2/edit', 'everybody', () => true],
	['/rooms/2/edit', 'this person', ({ person }: Seen) => person.id === '4'],
	['/rooms/2/edit', 'this room', ({ values }: Seen) => !values.icom],
	['/rooms/new', 'everybody', () => true],
	['/rooms/new', 'this person', ({ person }: Seen) => person.id === '4']
])('a form at %s that needs a value hidden from %s says so before any typing', (path, _, hidden) =>
	Effect.gen(function* () {
		setsRoom({ capacity: { hidden } });
		const { url } = yield* startDemo(few);
		const session = yield* app.visit(url, { person: '4', url: path });
		yield* session.answered;
		const title = path === '/rooms/new' ? 'You cannot create a room' : 'You cannot save this room';
		yield* session
			.expect(alert)
			.toHaveText(
				`${title}This needs the value of "Capacity", and you may not see or change it. Ask somebody who may.`
			);
		yield* session.expect(app.button('Save')).toBeAbsent();
		yield* session.expect(app.button('Create room')).toBeAbsent();
		yield* session.expect(notes).toHaveAttribute('readonly', '');
		yield* session.click(Locator.and(app.button('Close'), Locator.text('Close')));
		yield* session.answered;
		yield* session.expect(app.surface).toBeAbsent();
		expect(session.commandIds('AddRoom')).toEqual([]);
	}).pipe(Effect.scoped, Effect.runPromise)
);

test.each([
	['a new room has no input that nobody may use', () => true, '/rooms/new', false],
	[
		'a new room has no input that this person may not use',
		({ person }: Seen) => person.id === '4',
		'/rooms/new',
		false
	],
	[
		'a new room has the input that another one opens',
		({ values }: Seen) => !values.bookable,
		'/rooms/new',
		true
	],
	['a room has the closed input with its value', () => true, '/rooms/2/edit', true]
])('%s', (_, readOnly, path, stands) =>
	Effect.gen(function* () {
		setsRoom({ icom: { readOnly } });
		const { url } = yield* startDemo(few);
		const session = yield* app.visit(url, { person: '4', url: path });
		yield* session.answered;
		yield* session.expect(name).toExist();
		yield* stands ? session.expect(intercom).toExist() : session.expect(intercom).toBeAbsent();
	}).pipe(Effect.scoped, Effect.runPromise)
);

test('a new room whose name nobody may set says so before any typing', () =>
	Effect.gen(function* () {
		setsRoom({ name: { readOnly: () => true } });
		const { url } = yield* startDemo(few);
		const session = yield* app.visit(url, { person: '4', url: '/rooms/new' });
		yield* session.answered;
		yield* session
			.expect(alert)
			.toHaveText(
				'You cannot create a roomThis needs the value of "Name", and you may not see or change it. Ask somebody who may.'
			);
	}).pipe(Effect.scoped, Effect.runPromise));

const lacks = (title: string) =>
	`You cannot create a room yetThis needs the value of "${title}", and with these inputs you may not see or change it. Change another input.`;

test.each([
	['capacity', 'hidden', 'Capacity', '4'],
	['capacity', 'readOnly', 'Capacity', '4'],
	['name', 'readOnly', 'Name', 'Attic']
])(
	'a new room whose %s is %s until Intercom is ticked names it on submit and goes out',
	(field, access, title, value) =>
		Effect.gen(function* () {
			setsRoom({ [field]: { [access]: ({ values }: Seen) => !values.icom } });
			const { url } = yield* startDemo(few);
			const session = yield* app.visit(url, { person: '4', url: '/rooms/new' });
			yield* session.answered;
			yield* session.expect(alert).toBeAbsent();
			yield* field === 'name' ? session.type(capacity, '4') : session.type(name, 'Attic');
			yield* session.click(app.button('Create room'));
			yield* session.answered;
			yield* session.expect(alert).toHaveText(lacks(title));
			expect(session.commandIds('AddRoom')).toEqual([]);
			yield* session.click(intercom);
			yield* session.answered;
			yield* session.expect(alert).toBeAbsent();
			yield* session.type(HtmlLocator.label(title), value);
			yield* session.click(app.button('Create room'));
			yield* session.answered;
			yield* session.expect(app.surface).toBeAbsent();
			expect(session.inputs('AddRoom')).toMatchObject([{ name: 'Attic', capacity: 4, icom: true }]);
		}).pipe(Effect.scoped, Effect.runPromise)
);

test('a tick that locks a needed value of a new room can be taken back', () =>
	Effect.gen(function* () {
		setsRoom({ capacity: { hidden: ({ values }: Seen) => values.icom } });
		const { url } = yield* startDemo(few);
		const session = yield* app.visit(url, { person: '4', url: '/rooms/new' });
		yield* session.answered;
		yield* session.type(name, 'Attic');
		yield* session.type(capacity, '4');
		yield* session.click(intercom);
		yield* session.click(app.button('Create room'));
		yield* session.answered;
		yield* session.expect(Locator.text('You cannot create a room yet')).toExist();
		yield* session.click(intercom);
		yield* session.click(app.button('Create room'));
		yield* session.answered;
		expect(session.inputs('AddRoom')).toMatchObject([{ name: 'Attic', capacity: 4, icom: false }]);
	}).pipe(Effect.scoped, Effect.runPromise));

test('an untouched form opens as soon as somebody else opens the value it needs', () =>
	Effect.gen(function* () {
		setsRoom({ capacity: { hidden: ({ values }: Seen) => values.icom } });
		const rooms = set.rooms.map((each) => (each.id === '2' ? { ...each, icom: true } : each));
		const { url, client } = yield* startDemo({ ...few, rooms });
		const session = yield* app.visit(url, { person: '4', url: '/rooms/2/edit' });
		yield* session.answered;
		yield* session.streamed;
		yield* session.expect(alert).toExist();
		yield* client.ChangeRoom({ roomId: '2', changes: { icom: false } });
		yield* session.streamed;
		yield* session.streamed;
		yield* session.expect(alert).toBeAbsent();
		yield* session.expect(capacity).toHaveValue(`${room.capacity}`);
		yield* session.type(notes, 'Mind your head.');
		yield* session.click(app.button('Save'));
		yield* session.answered;
		expect(session.inputs('AddRoom')).toMatchObject([
			{ capacity: room.capacity, icom: false, notes: 'Mind your head.' }
		]);
	}).pipe(Effect.scoped, Effect.runPromise));

test('a locked field shows and sends the value that somebody else has saved since', () =>
	Effect.gen(function* () {
		setsRoom({ capacity: { readOnly: () => true } });
		const { url, client } = yield* startDemo(few);
		const session = yield* app.visit(url, { person: '4', url: '/rooms/2/edit' });
		yield* session.answered;
		yield* session.streamed;
		yield* session.type(notes, 'Mind your head.');
		yield* client.ChangeRoom({ roomId: '2', changes: { capacity: 333 } });
		yield* session.streamed;
		yield* session.streamed;
		yield* session.expect(capacity).toHaveValue('333');
		yield* session.click(app.button('Save'));
		yield* session.answered;
		expect(session.inputs('AddRoom')).toMatchObject([{ capacity: 333, notes: 'Mind your head.' }]);
	}).pipe(Effect.scoped, Effect.runPromise));

test('the dialog of an action sends the value of a locked field that somebody else has saved since', () =>
	Effect.gen(function* () {
		setsRoom({ capacity: { readOnly: () => true } });
		const { url, client } = yield* startDemo(few);
		const session = yield* app.visit(url, { person: '4', url: '/rooms/2' });
		yield* session.answered;
		yield* session.streamed;
		yield* session.click(app.button('Rewrite'));
		yield* session.answered;
		yield* session.type(notes, 'Mind your head.');
		yield* client.ChangeRoom({ roomId: '2', changes: { capacity: 333 } });
		yield* session.streamed;
		yield* session.streamed;
		yield* session.expect(capacity).toHaveValue('333');
		yield* session.click(app.button('Rewrite room'));
		yield* session.answered;
		expect(session.inputs('AddRoom')).toMatchObject([{ capacity: 333, notes: 'Mind your head.' }]);
	}).pipe(Effect.scoped, Effect.runPromise));

test('typing after a save without an answer sends the value of a locked field that is saved by now', () =>
	Effect.gen(function* () {
		setsRoom({ capacity: { readOnly: () => true } });
		const { url, client, cut, restore } = yield* startDemo(few);
		const session = yield* app.visit(url, { person: '4', url: '/rooms/2/edit' });
		yield* session.answered;
		yield* session.streamed;
		yield* session.type(notes, 'Mind your head.');
		yield* cut;
		yield* session.click(app.button('Save'));
		yield* session.progressed;
		yield* Effect.andThen(session.progressed, session.wait('2 seconds')).pipe(
			Effect.repeat({ times: 4 })
		);
		yield* session.progressed;
		yield* session.expect(Locator.text('No answer from the server')).toExist();
		yield* restore;
		yield* client.ChangeRoom({ roomId: '2', changes: { capacity: 333 } });
		yield* session.wait('2 seconds');
		yield* session.streamed;
		yield* session.streamed;
		yield* session.type(notes, 'Mind your head. Really.');
		yield* session.expect(capacity).toHaveValue('333');
		yield* session.click(app.button('Save'));
		yield* session.answered;
		expect(session.inputs('AddRoom').at(-1)).toMatchObject({
			capacity: 333,
			notes: 'Mind your head. Really.'
		});
		expect((yield* client.RoomDetails({ id: '2' }))?.record).toMatchObject({ capacity: 333 });
	}).pipe(Effect.scoped, Effect.runPromise));

test('a locked field goes out with the value of a refusal that is newer than the page', () =>
	Effect.gen(function* () {
		const [booking] = few.bookings;
		const { id: bookingId = '', roomId = '', revision = 0 } = booking ?? {};
		const { url, client } = yield* startDemo(few);
		const session = yield* app.visit(url, { url: `/bookings/${bookingId}/edit` });
		yield* session.answered;
		yield* session.type(HtmlLocator.label('Code (optional)'), 'BK-901');
		yield* session.hold();
		const saved = yield* client.ChangeBooking({
			bookingId,
			roomId,
			revision,
			changes: { code: 'BK-900' }
		});
		yield* session.click(app.button('Save'));
		yield* session.progressed;
		yield* session.expect(alert).toExist();
		yield* session.click(app.button('Save'));
		yield* session.progressed;
		expect(session.inputs('ChangeBooking')).toMatchObject([
			{ revision, changes: { code: 'BK-901' } },
			{ revision: saved.reply.booking?.revision, changes: { code: 'BK-901' } }
		]);
	}).pipe(Effect.scoped, Effect.runPromise));

test('a save without an answer goes out again as it was, also once the page has the new record', () =>
	Effect.gen(function* () {
		const [booking] = few.bookings;
		const { url, cut, restore, dropReplyTo } = yield* startDemo(few);
		const session = yield* app.visit(url, { url: `/bookings/${booking?.id}/edit` });
		yield* session.answered;
		yield* session.type(HtmlLocator.label('Code (optional)'), 'BK-901');
		yield* dropReplyTo('ChangeBooking');
		yield* session.click(app.button('Save'));
		yield* session.progressed;
		yield* cut;
		yield* Effect.andThen(session.progressed, session.wait('2 seconds')).pipe(
			Effect.repeat({ times: 4 })
		);
		yield* session.progressed;
		yield* session.expect(Locator.text('No answer from the server')).toExist();
		yield* restore;
		yield* session.wait('2 seconds');
		yield* session.streamed;
		yield* session.expect(HtmlLocator.role('heading', { level: 1 })).toHaveText('BK-901');
		yield* session.click(app.button('Send again'));
		yield* session.answered;
		yield* session.expect(app.surface).toBeAbsent();
		const sent = session.inputs('ChangeBooking').map((input) => JSON.stringify(input));
		expect(sent.length).toBeGreaterThan(1);
		expect(new Set(sent).size).toBe(1);
	}).pipe(Effect.scoped, Effect.runPromise));

test('a new room goes out without a hidden value that may stay empty', () =>
	Effect.gen(function* () {
		Object.assign(Rooms, { access: { rate: { hidden: () => true } } });
		const { url } = yield* startDemo(few);
		const session = yield* app.visit(url, { person: '4', url: '/rooms/new' });
		yield* session.answered;
		yield* session.type(HtmlLocator.label('Name'), 'Attic');
		yield* session.type(HtmlLocator.label('Capacity'), '4');
		yield* session.click(app.button('Create room'));
		yield* session.answered;
		expect(session.inputs('AddRoom')).toMatchObject([{ name: 'Attic', capacity: 4, rate: null }]);
	}).pipe(Effect.scoped, Effect.runPromise));

test('an open field that nobody touched shows and sends the newest value', () =>
	Effect.gen(function* () {
		const { url, client } = yield* startDemo(few);
		const session = yield* app.visit(url, { person: '4', url: '/rooms/2/edit' });
		yield* session.answered;
		yield* session.streamed;
		yield* session.type(notes, 'Mind your head.');
		yield* client.ChangeRoom({ roomId: '2', changes: { capacity: 33 } });
		yield* session.streamed;
		yield* session.streamed;
		yield* session.expect(capacity).toHaveValue('33');
		yield* session.expect(notes).toHaveValue('Mind your head.');
		yield* session.click(app.button('Save'));
		yield* session.answered;
		expect(session.inputs('AddRoom')).toEqual([
			{
				roomId: '2',
				...room,
				capacity: 33,
				notes: 'Mind your head.'
			}
		]);
	}).pipe(Effect.scoped, Effect.runPromise));

test.each([
	['Name', 'name', name],
	['Notes', 'notes', notes]
])('a %s that can be set once is open while the person types it', (_, field, input) =>
	Effect.gen(function* () {
		setsRoom({ [field]: { readOnly: ({ values }: Seen) => Boolean(values[field as 'name']) } });
		const { url } = yield* startDemo(few);
		const session = yield* app.visit(url, { person: '4', url: '/rooms/new' });
		yield* session.answered;
		yield* session.type(name, 'A');
		yield* session.type(name, 'Attic');
		yield* session.type(capacity, '4');
		yield* session.type(notes, 'A');
		yield* session.type(notes, 'A long text');
		yield* session.expect(input).toHaveAttribute('readonly', false);
		yield* session.click(app.button('Create room'));
		yield* session.answered;
		expect(session.inputs('AddRoom')).toMatchObject([
			{ name: 'Attic', capacity: 4, notes: 'A long text' }
		]);
	}).pipe(Effect.scoped, Effect.runPromise)
);

test('a text that another input locks stays, and the form says that it will not be saved', () =>
	Effect.gen(function* () {
		setsRoom({ notes: { readOnly: ({ values }: Seen) => values.icom } });
		const { url } = yield* startDemo(few);
		const session = yield* app.visit(url, { person: '4', url: '/rooms/new' });
		const lockedNotes = HtmlLocator.label('Notes');
		const warning = Locator.text('You can no longer change this. It will not be saved.');
		yield* session.answered;
		yield* session.type(name, 'Attic');
		yield* session.type(capacity, '4');
		yield* session.type(notes, 'A long text');
		yield* session.click(intercom);
		yield* session.expect(lockedNotes).toHaveValue('A long text');
		yield* session.expect(lockedNotes).toHaveAttribute('readonly', '');
		yield* session.expect(warning).toExist();
		yield* session.click(intercom);
		yield* session.expect(notes).toHaveValue('A long text');
		yield* session.expect(warning).toBeAbsent();
		yield* session.click(intercom);
		yield* session.click(app.button('Create room'));
		yield* session.answered;
		expect(session.inputs('AddRoom')).toEqual([]);
		yield* session.click(app.button('Create room'));
		yield* session.answered;
		expect(session.inputs('AddRoom')).toMatchObject([{ name: 'Attic', icom: true, notes: '' }]);
	}).pipe(Effect.scoped, Effect.runPromise));
