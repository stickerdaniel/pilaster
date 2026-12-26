import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { test, vi } from 'vitest';
import * as Admin from '#repo/core';
import { ActingPerson, MayChangeRooms } from '../acting.ts';
import '../admin.ts';
import { Room } from '../directory.ts';
import { generateFixtures } from '../fixtures.ts';
import { startDemo } from '../testing/server.ts';
import { Rooms } from './Rooms.ts';

const { set } = Effect.runSync(generateFixtures(Date.UTC(2027, 0, 4, 12), 1000));
vi.setConfig({ testTimeout: 60_000 });

const { capacity, icom } = Room.fields;
class ResizeRoom extends Domain.Command('ChangeRoom', {
	middleware: [ActingPerson, MayChangeRooms],
	input: {
		roomId: Schema.String,
		name: Schema.String,
		size: Schema.optional(Schema.Struct({ capacity, icom }))
	}
}) {}
const Resize = Admin.Action('Edit', {
	command: ResizeRoom,
	right: MayChangeRooms,
	on: Room,
	title: 'Edit',
	submit: 'Save',
	given: { roomId: 'id' }
});

test('a hidden input of an optional group is missing only once the group is sent', async () => {
	Object.assign(Rooms, { update: Resize, access: { capacity: { hidden: () => true } } });
	const { button, visit } = await import('../testing/app.ts');
	await Effect.gen(function* () {
		const { url } = yield* startDemo({ ...set, bookings: set.bookings.slice(0, 8) });
		const session = yield* visit(url, { person: '4', url: '/rooms/2/edit' });
		const intercom = HtmlLocator.role('checkbox', { name: /Intercom/ });
		const lacks = Locator.text('You cannot save this room yet', { exact: false });
		yield* session.answered;
		yield* session.expect(HtmlLocator.role('alert')).toBeAbsent();
		yield* session.type(HtmlLocator.label('Name (optional)'), 'Attic');
		yield* session.click(intercom);
		yield* session.click(button('Save'));
		yield* session.progressed;
		yield* session.expect(lacks).toExist();
		yield* session.click(intercom);
		yield* session.expect(lacks).toBeAbsent();
		yield* session.click(button('Save'));
		yield* session.progressed;
		yield* session.expect(HtmlLocator.role('alert')).toBeAbsent();
		yield* session.expect(button('Save')).toHaveAttribute('aria-busy', 'true');
	}).pipe(Effect.scoped, Effect.runPromise);
});
