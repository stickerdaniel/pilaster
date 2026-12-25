import * as Effect from 'effect/Effect';
import * as Struct from 'effect/Struct';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { afterEach, beforeAll, expect, test, vi } from 'vitest';
import * as Admin from '#repo/core';
import { MayChangeRooms } from '../acting.ts';
import { Room } from '../directory.ts';
import { generateFixtures } from '../fixtures.ts';
import { AddRoom, ChangeRoom } from '../room.ts';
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
const Change = Admin.Action('Change', {
	command: ChangeRoom,
	right: MayChangeRooms,
	on: Room,
	title: 'Change',
	given: { roomId: 'id' }
});

let app: typeof App;
beforeAll(async () => {
	Object.assign(Rooms, { update: Whole, actions: [...Rooms.actions, Change] });
	app = await import('../testing/app.ts');
});

const { access } = Rooms;
afterEach(() => void Object.assign(Rooms, { access }));

const room = set.rooms.find(({ id }) => id === '2') as Room;
const notes = HtmlLocator.label('Notes (optional)');
const alert = HtmlLocator.role('alert');

test('a command that takes the whole room gets the stored value of a locked field', () =>
	Effect.gen(function* () {
		Object.assign(Rooms, { access: { capacity: () => 'readOnly', rate: () => 'readOnly' } });
		const { url } = yield* startDemo(few);
		const session = yield* app.visit(url, { person: '4', url: '/rooms/2/edit' });
		yield* session.answered;
		yield* session.type(notes, 'Mind your head.');
		yield* session.click(app.button('Save'));
		yield* session.answered;
		yield* session.expect(app.surface).toBeAbsent();
		expect(session.inputs('AddRoom')).toEqual([
			{ roomId: '2', ...Struct.omit(room, ['id', 'status']), notes: 'Mind your head.' }
		]);
	}).pipe(Effect.scoped, Effect.runPromise));

test.each([
	['/rooms/2/edit', 'You cannot save this room'],
	['/rooms/new', 'You cannot create a room']
])('a form at %s that lacks a hidden value says so before any typing', (path, title) =>
	Effect.gen(function* () {
		Object.assign(Rooms, { access: { capacity: () => 'hidden' } });
		const { url } = yield* startDemo(few);
		const session = yield* app.visit(url, { person: '4', url: path });
		yield* session.answered;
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

test('a new room goes out without a hidden value that may stay empty', () =>
	Effect.gen(function* () {
		Object.assign(Rooms, { access: { rate: () => 'hidden' } });
		const { url } = yield* startDemo(few);
		const session = yield* app.visit(url, { person: '4', url: '/rooms/new' });
		yield* session.answered;
		yield* session.type(HtmlLocator.label('Name'), 'Attic');
		yield* session.type(HtmlLocator.label('Capacity'), '4');
		yield* session.click(app.button('Create room'));
		yield* session.answered;
		expect(session.inputs('AddRoom')).toMatchObject([{ name: 'Attic', capacity: 4, rate: null }]);
	}).pipe(Effect.scoped, Effect.runPromise));
