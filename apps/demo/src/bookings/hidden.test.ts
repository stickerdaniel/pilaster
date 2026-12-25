import * as Effect from 'effect/Effect';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { afterEach, expect, test, vi } from 'vitest';
import type { Booking } from '../booking.ts';
import { generateFixtures } from '../fixtures.ts';
import { button, surface, visit } from '../testing/app.ts';
import { startDemo } from '../testing/server.ts';
import { Bookings } from './Bookings.ts';
import { period } from './format.ts';

const { set } = Effect.runSync(generateFixtures(Date.UTC(2027, 0, 4, 12), 1000));
const few = { ...set, bookings: set.bookings.slice(0, 8) };
vi.setConfig({ testTimeout: 60_000 });

const { access } = Bookings;
afterEach(() => void Object.assign(Bookings, { access }));

const booking = few.bookings.find(({ status }) => status === 'confirmed') as Booking;
const nameIn = (all: ReadonlyArray<{ readonly id: string; readonly name: string }>, id = '') =>
	all.find((each) => each.id === id)?.name ?? '';
const room = nameIn(set.rooms, booking.roomId);
const person = nameIn(set.persons, booking.personId);
const time = period(booking.start, booking.end);

const hidden = () => 'hidden';

test.each([
	[
		'Cancel booking',
		{ personId: hidden, teamId: hidden },
		`A person loses ${room} on ${time}. Others can book that time again.`
	],
	[
		'Remove',
		{ personId: hidden, roomId: hidden, code: hidden },
		`A code leaves the list for good: the booking of a person for a room on ${time}, with its reason. You cannot undo this.`
	],
	['Cancel booking', { start: hidden }, 'Some details of this booking are hidden from you.']
])('the dialog of %s names nothing that a rule hides', (action, access, sentence) =>
	Effect.gen(function* () {
		Object.assign(Bookings, { access });
		const { url } = yield* startDemo(few);
		const session = yield* visit(url, { url: `/bookings/${booking.id}` });
		yield* session.answered;
		yield* session.click(button(action));
		yield* session.answered;
		const [text = ''] = session.root.all(surface).map(Locator.textOf);
		expect(text).toContain(sentence);
		if ('personId' in access) expect(text).not.toContain(person);
	}).pipe(Effect.scoped, Effect.runPromise)
);

test('a change by somebody else names no person that a rule hides', () =>
	Effect.gen(function* () {
		Object.assign(Bookings, {
			access: {
				personId: ({ person }: { person: { id: string } }) =>
					person.id === '5' ? 'hidden' : 'open'
			}
		});
		const teamsOf = (id: string) => set.persons.find((each) => each.id === id)?.teamIds ?? [];
		const shared = few.bookings.find(({ personId }) => teamsOf(personId).length > 1) as Booking;
		const otherTeam = teamsOf(shared.personId).find((id) => id !== shared.teamId);
		const { url, client } = yield* startDemo(few);
		const session = yield* visit(url, { person: '5', url: `/bookings/${shared.id}/edit` });
		yield* session.answered;
		yield* session.click(HtmlLocator.role('combobox', { name: 'Team' }));
		yield* session.click(HtmlLocator.role('option', { name: nameIn(set.teams, otherTeam) }));
		const next = set.persons.find(({ teamIds: [teamId] }) => teamId && teamId !== otherTeam);
		const [teamId = ''] = next?.teamIds ?? [];
		yield* client.ChangeBooking({
			bookingId: shared.id,
			roomId: shared.roomId,
			revision: shared.revision,
			changes: { personId: next?.id ?? '', teamId }
		});
		yield* session.click(button('Save'));
		yield* session
			.expect(HtmlLocator.role('alert'))
			.toHaveText(
				`${nameIn(set.persons, '1')} changed the person to a person, ${nameIn(set.teams, teamId)}. Save again to replace it with yours.`
			);
	}).pipe(Effect.scoped, Effect.runPromise));
