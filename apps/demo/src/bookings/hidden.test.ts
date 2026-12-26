import * as Effect from 'effect/Effect';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { afterEach, expect, test, vi } from 'vitest';
import type { Booking } from '../booking.ts';
import type { Person } from '../directory.ts';
import { generateFixtures } from '../fixtures.ts';
import { button, surface, visit } from '../testing/app.ts';
import { startDemo } from '../testing/server.ts';
import { Bookings, Edit } from './Bookings.ts';
import { period, toInput } from './format.ts';

const { set } = Effect.runSync(generateFixtures(Date.UTC(2027, 0, 4, 12), 1000));
const few = { ...set, bookings: set.bookings.slice(0, 8) };
vi.setConfig({ testTimeout: 60_000 });

const { access } = Bookings;
const changedMeanwhile: { readonly current?: unknown } = Edit.refusals['ChangedMeanwhile'] ?? {};
const { current } = changedMeanwhile;
afterEach(() => {
	Object.assign(Bookings, { access });
	Object.assign(changedMeanwhile, { current });
});

const booking = few.bookings.find(({ status }) => status === 'confirmed') as Booking;
const nameIn = (all: ReadonlyArray<{ readonly id: string; readonly name: string }>, id = '') =>
	all.find((each) => each.id === id)?.name ?? '';
const room = nameIn(set.rooms, booking.roomId);
const person = nameIn(set.persons, booking.personId);
const time = period(booking.start, booking.end);
const author = nameIn(set.persons, '1');

type Session = Effect.Success<ReturnType<typeof visit>>;
interface Viewed {
	readonly person: Person;
	readonly values: Booking;
}

const hidden = { hidden: () => true };
const CHANGED = 'This booking has changed, and some of its details are hidden from you.';
const AGAIN = `${CHANGED} Save again to replace it with yours.`;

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

const teamsOf = (id: string) => set.persons.find((each) => each.id === id)?.teamIds ?? [];
const shared = few.bookings.find(({ personId }) => teamsOf(personId).length > 1) as Booking;
const otherTeam = teamsOf(shared.personId).find((id) => id !== shared.teamId);
const next = set.persons.find(({ teamIds: [id] }) => id && id !== otherTeam) as Person;
const [teamId = ''] = next.teamIds;

const asViewer = { hidden: ({ person: { id } }: Viewed) => id === '5' };
const chooses = (label: string, name: string) =>
	Effect.fn(function* (session: Session) {
		yield* session.click(HtmlLocator.role('combobox', { name: label }));
		yield* session.click(HtmlLocator.role('option', { name }));
	});
const typesEnd = (session: Session) =>
	session.type(HtmlLocator.label('End'), toInput(shared.end + 120_000));

test.each([
	{
		hides: 'the person',
		access: { personId: asViewer },
		changes: { personId: next.id, teamId },
		mine: chooses('Team', nameIn(set.teams, otherTeam)),
		sentence: `${author} changed the person to a person, ${nameIn(set.teams, teamId)}. Save again to replace it with yours.`
	},
	{
		hides: 'the team of the new person',
		access: {
			teamId: { hidden: ({ values }: Viewed) => values.personId === next.id }
		},
		changes: { personId: next.id, teamId },
		mine: chooses('Person', nameIn(set.persons, '7')),
		sentence: `${author} changed the person to ${next.name}, a team. Save again to replace it with yours.`
	},
	{
		hides: 'the start',
		access: { start: asViewer },
		changes: { end: shared.end + 60_000 },
		mine: typesEnd,
		sentence: AGAIN
	}
])('a change by somebody else tells nothing where a rule hides $hides', (scenario) =>
	Effect.gen(function* () {
		const { access, changes, mine, sentence } = scenario;
		Object.assign(Bookings, { access });
		const { url, client } = yield* startDemo(few);
		const session = yield* visit(url, { person: '5', url: `/bookings/${shared.id}/edit` });
		yield* session.answered;
		yield* mine(session);
		const { id: bookingId, roomId, revision } = shared;
		yield* client.ChangeBooking({ bookingId, roomId, revision, changes });
		yield* session.click(button('Save'));
		yield* session.answered;
		const alerts = session.root.all(HtmlLocator.role('alert')).map(Locator.textOf);
		expect(alerts[0]).toBe(sentence);
	}).pipe(Effect.scoped, Effect.runPromise)
);

test.each([
	['the whole booking again', ({ booking }: { booking: Booking }) => ({ ...booking }), AGAIN],
	['a part of it', ({ booking }: { booking: Booking }) => ({ end: booking.end }), AGAIN],
	['nothing', () => undefined, CHANGED]
])(
	'a refusal tells no hidden start when its rule gives %s as the current state',
	(_, current, sentence) =>
		Effect.gen(function* () {
			Object.assign(Bookings, { access: { start: asViewer } });
			Object.assign(changedMeanwhile, { current });
			const { url, client } = yield* startDemo(few);
			const session = yield* visit(url, { person: '5', url: `/bookings/${shared.id}/edit` });
			yield* session.answered;
			yield* typesEnd(session);
			const { id: bookingId, roomId, revision } = shared;
			const changes = { end: shared.end + 60_000 };
			yield* client.ChangeBooking({ bookingId, roomId, revision, changes });
			yield* session.click(button('Save'));
			yield* session.answered;
			const alerts = session.root.all(HtmlLocator.role('alert')).map(Locator.textOf);
			expect(alerts).toEqual([sentence]);
		}).pipe(Effect.scoped, Effect.runPromise)
);
