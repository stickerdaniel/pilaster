import * as Context from 'effect/Context';
import * as Deferred from 'effect/Deferred';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as KeyValueStore from 'effect/persistence/KeyValueStore';
import type * as Scope from 'effect/Scope';
import * as SubscriptionRef from 'effect/SubscriptionRef';
import { Router } from 'effect/ui';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { expect, test } from 'vitest';
import { Sessions } from '#repo/ui';
import { CurrentPerson, SessionEnded } from './acting.ts';
import type { Booking } from './booking.ts';
import { toInput } from './bookings/format.ts';
import { personWith } from './ChoosePerson.ts';
import type { TeamBooking } from './fixtures.ts';
import { generateRecords } from './testing/records.ts';
import { AppRoute, DemoSessions } from './pages.ts';
import { button, searchField, surface, visit } from './testing/app.ts';
import { input } from './testing/forms.ts';
import { startDemo } from './testing/server.ts';

const HOUR = 3_600_000;
const { set } = Effect.runSync(generateRecords());
const few = { ...set, bookings: set.bookings.slice(0, 8) };
const some = { ...set, bookings: set.bookings.slice(0, 200) };
const target = few.bookings[0] as TeamBooking;

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

type Session = Effect.Success<ReturnType<typeof visit>>;

const idOf = (id: string) => id as Parameters<typeof Sessions.Service.signOut>[0];
const nameOf = (id: string) => set.persons.find((person) => person.id === id)?.name ?? '';
const idsOf = (person: string) =>
	some.bookings.filter(({ personId }) => personId === person).map(({ id }) => id);
const signIn = HtmlLocator.role('alertdialog');
const ended = Locator.inside(signIn, Locator.text('Your session has ended'));
const reason = HtmlLocator.label('Reason (optional)');
const newBooking = button('New booking');
const everything = { search: '' } as const;
const heading = HtmlLocator.role('heading', { level: 1 });
const badge = Locator.attr('data-slot', 'badge');

const returnToTab = Effect.fn(function* (session: Session) {
	yield* session.setVisible(false);
	yield* session.setVisible(true);
	yield* session.answered;
});

const chooseAndEnter = Effect.fn(function* (session: Session, person: string) {
	const picker = Locator.inside(signIn, HtmlLocator.role('combobox', { name: 'Person' }));
	yield* session.click(picker);
	yield* session.click(HtmlLocator.role('option', { name: nameOf(person) }));
	yield* session.expect(picker).toHaveText(new RegExp(nameOf(person)));
	yield* session.click(button(`Sign in as ${nameOf(person)}`));
	yield* session.answered;
});

test('without a session nothing is read, and the chosen person opens the address', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const session = yield* visit(url, { person: null, url: `/bookings/${target.id}` });
			yield* session.expect(signIn).toExist();
			expect(session.inputs('BookingRecord')).toEqual([]);
			yield* session.click(button('Sign in'));
			yield* session.expect(HtmlLocator.role('alert')).toHaveText('Choose a person.');
			yield* chooseAndEnter(session, '1');
			yield* session.expect(signIn).toBeAbsent();
			yield* session.expect(HtmlLocator.role('heading', { level: 1 })).toHaveText(target.code);
		})
	));

test('a member has no way to create a booking, and one sent by hand changes nothing', () =>
	run(
		Effect.gen(function* () {
			const { url, client, clientOf } = yield* startDemo(few);
			const session = yield* visit(url, { person: '6' });
			yield* session.answered;
			expect(session.codes()).toHaveLength(1);
			yield* session.expect(newBooking).toBeAbsent();
			yield* session.follow('/bookings/new');
			yield* session.answered;
			yield* session.expect(surface).toBeAbsent();
			expect(session.history.current().url).toBe('/bookings');

			const linked = yield* visit(url, { person: '6', url: '/bookings/new' });
			yield* linked.answered;
			yield* linked.expect(surface).toBeAbsent();
			const opened = linked.root.frames().filter((frame) => frame.includes('Create another'));
			expect(opened).toEqual([]);
			expect(linked.history.current().url).toBe('/bookings');

			const office = yield* visit(url, { url: '/bookings/new' });
			yield* office.answered;
			yield* office.expect(surface).toExist();

			const member = yield* clientOf('6');
			const { roomId, personId, teamId, end } = target;
			const refused = yield* Effect.flip(
				member.SubmitBooking({
					bookingId: 'by-hand',
					roomId,
					personId,
					teamId,
					start: end + HOUR,
					end: end + 2 * HOUR,
					code: '',
					reason: ''
				})
			);
			expect(refused._tag).toBe('NotAllowed');
			expect(yield* client.BookingCount(everything)).toBe(8);
			expect(yield* client.BookingRecord({ bookingId: 'by-hand' })).toBeNull();
		})
	));

test('the second person of a tab sees only their own entries, also on the way back', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(some);
			const store = yield* KeyValueStore.KeyValueStore;
			const session = yield* visit(url, { store, person: '12' });
			yield* session.answered;
			expect(session.codes()).toEqual(idsOf('12'));
			yield* session.follow(`/bookings/${idsOf('12')[0]}`);
			yield* session.answered;
			yield* session.follow('/bookings?status=confirmed');
			yield* session.answered;

			yield* session.follow('/sign-out');
			yield* session.settled;
			yield* session.expect(signIn).toExist();
			yield* session.expect(Locator.tag('tbody')).toBeAbsent();
			expect(session.history.current().url).toBe('/');
			const before = session.root.frames().length;
			yield* chooseAndEnter(session, '9');
			yield* session.follow('/bookings');
			yield* session.answered;
			expect(session.codes()).toEqual(idsOf('9'));
			yield* session.expect(Locator.text(`${idsOf('9').length} bookings`)).toExist();

			yield* session.hold();
			const back = Effect.sync(() => session.history.go(-1));
			yield* Effect.repeat(Effect.andThen(back, session.settled), { times: 2 });
			yield* session.answered;
			const frames = session.root.frames().slice(before);
			const foreign = idsOf('12').map((id) => `BK-${id}`);
			const leaks = frames.filter(
				(frame) =>
					foreign.some((code) => new RegExp(`${code}(?!\\d)`).test(frame)) ||
					frame.includes(`${idsOf('12').length} bookings`)
			);
			expect(leaks).toEqual([]);
		}).pipe(Effect.provide(KeyValueStore.layerMemory))
	));

const typeInto = Effect.fn(function* (session: Session) {
	yield* session.answered;
	yield* session.pick(target.id, 'Edit');
	yield* session.answered;
	yield* session.type(reason, 'Pitch rehearsal');
	yield* session.type(input('End'), toInput(target.end + HOUR));
});

const save = Effect.fn(function* (session: Session) {
	yield* session.click(button('Save'));
	yield* session.progressed;
});

test('a session that ends at the save keeps the input, and the same person saves it once', () =>
	run(
		Effect.gen(function* () {
			const { url, client, endSessionsOf } = yield* startDemo(few);
			const session = yield* visit(url, { person: '4' });
			yield* typeInto(session);
			yield* endSessionsOf('4');
			yield* save(session);
			yield* session.expect(ended).toExist();
			yield* session.expect(reason).toHaveValue('Pitch rehearsal');
			const record = client.BookingRecord({ bookingId: target.id });
			expect((yield* record)?.revision).toBe(target.revision);
			yield* Effect.repeat(session.wait('2 seconds'), { times: 15 });
			yield* session.expect(Locator.text('No answer yet', { exact: false })).toBeAbsent();
			yield* session
				.expect(Locator.text('No answer from the server', { exact: false }))
				.toBeAbsent();

			yield* session.click(button(`Sign in as ${nameOf('4')}`));
			yield* session.answered;
			yield* session.expect(signIn).toBeAbsent();
			yield* session.expect(surface).toBeAbsent();
			yield* session.expect(Locator.text(`${target.code} saved`)).toExist();
			expect(new Set(session.commandIds('ChangeBooking')).size).toBe(1);
			expect(yield* record).toMatchObject({
				revision: target.revision + 1,
				reason: 'Pitch rehearsal'
			});
			expect((yield* record)?.history).toHaveLength(3);
		})
	));

test('a session that ends while a form is open waits with the form for the same person', () =>
	run(
		Effect.gen(function* () {
			const { url, client, endSessionsOf } = yield* startDemo(few);
			const session = yield* visit(url, { person: '4' });
			yield* typeInto(session);
			yield* endSessionsOf('4');
			yield* session.setVisible(false);
			yield* session.setVisible(true);
			yield* session.progressed;
			yield* session.expect(ended).toExist();
			yield* session.wait('2 seconds');
			yield* client.CancelBooking({ bookingId: '3', roomId: few.bookings[2]?.roomId ?? '' });
			yield* session.click(button(`Sign in as ${nameOf('4')}`));
			yield* session.answered;
			yield* session.expect(reason).toHaveValue('Pitch rehearsal');
			expect(session.rowOf('3')).toContain('Canceled');
			yield* session.click(button('Save'));
			yield* session.answered;
			yield* session.expect(surface).toBeAbsent();
			expect(yield* client.BookingRecord({ bookingId: target.id })).toMatchObject({
				revision: target.revision + 1,
				reason: 'Pitch rehearsal'
			});
		})
	));

test('a late refusal of the old session does not open the sign-in again', () =>
	run(
		Effect.gen(function* () {
			const { url, endSessionsOf } = yield* startDemo(few);
			const session = yield* visit(url, { person: '4' });
			yield* session.answered;
			yield* endSessionsOf('4');
			yield* session.hold(['BookingCount']);
			yield* session.setVisible(false);
			yield* session.setVisible(true);
			yield* session.progressed;
			yield* session.expect(ended).toExist();
			yield* session.click(button(`Sign in as ${nameOf('4')}`));
			yield* session.progressed;
			yield* session.expect(signIn).toBeAbsent();
			const before = session.root.frames().length;
			yield* session.answered;
			const frames = session.root.frames().slice(before);
			expect(frames.filter((frame) => frame.includes('session has ended'))).toEqual([]);
			yield* session.expect(Locator.text('8 bookings')).toExist();
		})
	));

const comeBack = Effect.fn(function* (session: Session) {
	yield* session.setVisible(false);
	yield* session.setVisible(true);
	yield* session.progressed;
});

const RETURNS = [
	{ after: 'a return to the tab', ends: false },
	{ after: 'the same person signs in again', ends: true }
];

const alertsIn = (session: Session) =>
	session.root.all(HtmlLocator.role('alert')).map(Locator.textOf);

const closeAndDiscard = Effect.fn(function* (session: Session) {
	yield* session.click(
		Locator.and(button('Close'), Locator.not(Locator.attr('aria-label', 'Close')))
	);
	yield* session.click(button('Discard'));
	yield* session.answered;
	yield* session.expect(surface).toBeAbsent();
});

test.each(RETURNS)(
	'a role that goes while the form is open and comes back keeps the input, after $after',
	({ ends }) =>
		run(
			Effect.gen(function* () {
				const { url, client, makeMember, changePerson, endSessionsOf } = yield* startDemo(few);
				const session = yield* visit(url, { person: '4', url: '/bookings/new' });
				yield* session.answered;
				const choose = (label: string, option: string) =>
					Effect.andThen(
						session.click(HtmlLocator.role('combobox', { name: label })),
						session.click(HtmlLocator.role('option', { name: option }))
					);
				yield* choose('Room', set.rooms[0]?.name ?? '');
				yield* choose('Person', nameOf('1'));
				yield* session.type(input('Start'), toInput(target.end + HOUR));
				yield* session.type(input('End'), toInput(target.end + 2 * HOUR));
				yield* session.type(reason, 'Pitch rehearsal');
				yield* makeMember('4');
				if (ends) yield* endSessionsOf('4');
				yield* comeBack(session);
				if (ends) yield* session.click(button(`Sign in as ${nameOf('4')}`));
				yield* session.answered;
				expect(session.codes()).toEqual(['3']);
				yield* session.expect(newBooking).toBeAbsent();
				yield* session.expect(reason).toHaveValue('Pitch rehearsal');
				yield* session
					.expect(HtmlLocator.role('combobox', { name: 'Person' }))
					.toHaveText(new RegExp(nameOf('1')));

				yield* session.expect(button('Create booking')).toBeAbsent();
				expect(alertsIn(session)).toContainEqual(
					expect.stringMatching(
						/You cannot create a booking.*"Room", and you may not see or change it/
					)
				);
				expect(yield* client.BookingCount(everything)).toBe(8);

				yield* changePerson('4', { role: 'office' });
				yield* comeBack(session);
				yield* session.answered;
				yield* session.expect(HtmlLocator.role('alert')).toBeAbsent();
				yield* session.expect(reason).toHaveValue('Pitch rehearsal');
				yield* session
					.expect(HtmlLocator.role('combobox', { name: 'Room' }))
					.toHaveText(new RegExp(set.rooms[0]?.name ?? ''));
				yield* session.click(button('Create booking'));
				yield* session.answered;
				yield* session.expect(surface).toBeAbsent();
				expect(yield* client.BookingCount(everything)).toBe(9);
			})
		)
);

const requested = some.bookings.find(
	({ personId, status }) => Number(personId) % 3 === 0 && status === 'requested'
) as Booking;

const giveAway = (client: Effect.Success<ReturnType<typeof startDemo>>['client']) => {
	const teamId = set.persons.find(({ id }) => id === '1')?.teamIds[0] ?? '';
	const { id: bookingId, roomId } = requested;
	return client.ChangeBooking({
		bookingId,
		roomId,
		revision: 1,
		changes: { personId: '1', teamId }
	});
};

test.each(RETURNS)(
	'a booking given to another person leaves Edit with its input open, after $after',
	({ ends }) =>
		run(
			Effect.gen(function* () {
				const { url, client, endSessionsOf } = yield* startDemo(some);
				const { id, personId } = requested;
				const session = yield* visit(url, { person: personId, url: `/bookings/${id}` });
				yield* session.answered;
				yield* session.click(button('Edit'));
				yield* session.answered;
				const typed = HtmlLocator.label('Reason (optional)');
				yield* session.type(typed, 'Pitch rehearsal');
				yield* giveAway(client);
				if (ends) yield* endSessionsOf(personId);
				yield* comeBack(session);
				if (ends) yield* session.click(button(`Sign in as ${nameOf(personId)}`));
				yield* session.answered;
				yield* session.expect(Locator.text('Booking not found')).toExist();
				yield* session.expect(typed).toHaveValue('Pitch rehearsal');

				yield* session.click(button('Save'));
				yield* session.answered;
				yield* session
					.expect(HtmlLocator.role('alert'))
					.toHaveText(/was not .*This booking is no longer available to you\./);
				yield* session.expect(typed).toHaveValue('Pitch rehearsal');
				yield* closeAndDiscard(session);
			})
		)
);

test('a form without input over a booking that is gone closes to the list', () =>
	run(
		Effect.gen(function* () {
			const { url, client } = yield* startDemo(some);
			const { id, personId } = requested;
			const session = yield* visit(url, { person: personId, url: `/bookings/${id}/edit` });
			yield* session.answered;
			yield* giveAway(client);
			yield* comeBack(session);
			yield* session.answered;
			yield* session.click(button('Cancel'));
			yield* session.answered;
			yield* session.expect(surface).toBeAbsent();
			expect(session.history.current().url).toBe('/bookings');
			expect(session.codes()).not.toContain(id);
		})
	));

test('another person finds none of the input, and nothing is saved', () =>
	run(
		Effect.gen(function* () {
			const { url, client, endSessionsOf } = yield* startDemo(few);
			const session = yield* visit(url, { person: '4' });
			yield* typeInto(session);
			yield* endSessionsOf('4');
			yield* save(session);
			yield* session.expect(ended).toExist();
			const before = session.root.frames().length;
			yield* chooseAndEnter(session, '5');
			yield* session.expect(surface).toBeAbsent();
			expect(session.history.current().url).toBe('/overview');
			yield* session.follow('/bookings');
			yield* session.answered;
			yield* session.pick(target.id, 'Edit');
			yield* session.answered;
			yield* session.expect(reason).toHaveValue(target.reason);
			yield* session.expect(Locator.text('No unsaved changes')).toExist();
			const frames = session.root.frames().slice(before + 1);
			expect(frames.filter((frame) => frame.includes('saved'))).toEqual(
				frames.filter((frame) => frame.includes('No unsaved changes'))
			);
			expect((yield* client.BookingRecord({ bookingId: target.id }))?.revision).toBe(
				target.revision
			);
		})
	));

const endBetweenSaveAndRead = Effect.fn(function* (session: Session, end: Effect.Effect<void>) {
	yield* typeInto(session);
	yield* session.hold(['BookingPage', 'BookingCount', 'BookingLastPage', 'BookingRecord']);
	yield* session.click(button('Save'));
	yield* session.progressed;
	yield* end;
	yield* session.release;
	yield* session.progressed;
	yield* session.expect(ended).toExist();
});

test('a session that ends between the save and its read shows the change to the same person', () =>
	run(
		Effect.gen(function* () {
			const { url, client, endSessionsOf } = yield* startDemo(few);
			const session = yield* visit(url, { person: '4' });
			yield* endBetweenSaveAndRead(session, endSessionsOf('4'));
			yield* session.expect(surface).toBeAbsent();
			const day = (at: number) =>
				new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short' }).format(at);
			expect(session.rowOf(target.id)).toContain(day(target.end + HOUR));
			yield* session.click(button(`Sign in as ${nameOf('4')}`));
			yield* session.answered;
			expect(session.rowOf(target.id)).toContain(day(target.end + HOUR));
			expect(session.commandIds('ChangeBooking')).toHaveLength(1);
			expect((yield* client.BookingRecord({ bookingId: target.id }))?.revision).toBe(
				target.revision + 1
			);
		})
	));

test('a session that ends between the save and its read leaves nothing for another person', () =>
	run(
		Effect.gen(function* () {
			const { url, client, endSessionsOf } = yield* startDemo(few);
			const session = yield* visit(url, { person: '4' });
			yield* endBetweenSaveAndRead(session, endSessionsOf('4'));
			const before = session.root.frames().length;
			yield* chooseAndEnter(session, '9');
			yield* session.expect(surface).toBeAbsent();
			yield* session.follow('/bookings');
			yield* session.answered;
			expect(session.codes()).toEqual(
				few.bookings.filter(({ personId }) => personId === '9').map(({ id }) => id)
			);
			const after = session.root.frames().slice(before + 1);
			expect(after.filter((frame) => frame.includes(`${target.code} saved`))).toEqual([]);
			expect(session.commandIds('ChangeBooking')).toHaveLength(1);
			expect((yield* client.BookingRecord({ bookingId: target.id }))?.revision).toBe(
				target.revision + 1
			);
		})
	));

test('a sign-out leaves nothing of the person in the store, and the history keeps bare addresses', () =>
	run(
		Effect.gen(function* () {
			const { url, endSessionsOf } = yield* startDemo(some);
			const store = yield* KeyValueStore.KeyValueStore;
			const search = '/bookings?search=quillfeather';
			const session = yield* visit(url, { store, person: '12', url: search });
			const walk = Effect.fn(function* () {
				yield* session.answered;
				yield* session.follow(`/bookings/${idsOf('12')[0]}`);
				yield* session.answered;
				yield* session.follow('/bookings');
				yield* session.answered;
				yield* session.wait('1 second');
				yield* session.answered;
			});
			yield* walk();
			const kept = Effect.map(store.keys, (keys) => keys.join(' '));
			expect(yield* kept).toContain('signed-in/12');

			yield* endSessionsOf('12');
			yield* session.setVisible(false);
			yield* session.setVisible(true);
			yield* session.progressed;
			yield* session.click(button(`Sign in as ${nameOf('12')}`));
			yield* session.answered;
			expect(yield* kept).toContain('signed-in/12');
			expect(session.history.entries()[0]).toBe(search);

			yield* endSessionsOf('12');
			yield* session.setVisible(false);
			yield* session.setVisible(true);
			yield* session.progressed;
			yield* chooseAndEnter(session, '9');
			yield* session.wait('1 second');
			yield* session.answered;
			expect(yield* kept).not.toMatch(/quillfeather|signed-in\/12/);
			const page = `/bookings/${idsOf('12')[0]}`;
			expect(session.history.entries()).toEqual([search, page, '/overview']);
			for (const back of [0, -1, -1]) {
				session.history.go(back);
				yield* session.answered;
				const { state } = session.history.current();
				expect(state).toEqual({ 'effect/ui': { index: session.history.index() } });
			}

			yield* session.follow('/bookings');
			yield* session.answered;
			yield* session.wait('1 second');
			yield* session.follow('/sign-out');
			yield* session.answered;
			yield* session.expect(signIn).toExist();
			expect(yield* store.keys).toEqual([]);
			expect(session.history.current().url).toBe('/');
		}).pipe(Effect.provide(KeyValueStore.layerMemory))
	));

test('a sign-in at the address of the sign-out holds and opens the start page', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const reloaded = yield* visit(url, { person: null, url: '/sign-out' });
			yield* reloaded.expect(signIn).toExist();
			expect(reloaded.history.current().url).toBe('/');

			const session = yield* visit(url, { person: null, url: '/bookings/2' });
			yield* session.follow('/sign-out');
			yield* chooseAndEnter(session, '4');
			yield* session.expect(signIn).toBeAbsent();
			expect(session.history.current().url).toBe('/overview');
			yield* session.follow('/bookings');
			yield* session.answered;
			expect(session.codes()).toHaveLength(8);
		})
	));

test('a sign-out that comes late leaves the next person signed in', () =>
	run(
		Effect.gen(function* () {
			const sessions = yield* Sessions;
			const personNow = Effect.map(
				SubscriptionRef.get(sessions.state),
				({ session }) => session?.id
			);
			yield* sessions.signIn({ person: personWith('12'), token: 'first' });
			yield* Effect.all(
				[
					sessions.signIn({ person: personWith('9'), token: 'second' }),
					sessions.signOut(idOf('12'))
				],
				{ concurrency: 2 }
			);
			expect(yield* personNow).toBe('9');
			yield* sessions.signOut(idOf('9'));
			expect(yield* personNow).toBeUndefined();
		}).pipe(
			Effect.provide(
				DemoSessions.pipe(
					Layer.provide([
						KeyValueStore.layerMemory,
						Router.memory({ routes: AppRoute, history: Router.memoryHistory('/bookings') })
					])
				)
			)
		)
	));

test('a sign-out in one tab closes the other, and leaves nothing of the person there', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(some);
			const store = yield* KeyValueStore.KeyValueStore;
			const signedIn = new Map<string, string>();
			const [own] = idsOf('12');
			const first = yield* visit(url, { store, signedIn, person: '12', url: `/bookings/${own}` });
			yield* first.answered;
			const second = yield* visit(url, { store, signedIn });
			yield* second.answered;
			expect(second.codes()).toEqual(idsOf('12'));
			yield* second.follow('/sign-out');
			yield* second.answered;

			yield* returnToTab(first);
			yield* first.expect(signIn).toExist();
			yield* first.expect(heading).toBeAbsent();
			expect(first.history.current().url).toBe('/');
			expect(yield* store.keys).toEqual([]);

			yield* chooseAndEnter(second, '9');
			yield* returnToTab(first);
			yield* first.expect(signIn).toBeAbsent();
			yield* first.follow('/bookings');
			yield* first.answered;
			expect(first.codes()).toEqual(idsOf('9'));
		}).pipe(Effect.provide(KeyValueStore.layerMemory))
	));

test('a new sign-in in one tab lets the same person go on with the input of the other', () =>
	run(
		Effect.gen(function* () {
			const { url, client, endSessionsOf } = yield* startDemo(few);
			const signedIn = new Map<string, string>();
			const first = yield* visit(url, { signedIn, person: '4' });
			yield* typeInto(first);
			const second = yield* visit(url, { signedIn });
			yield* second.answered;
			yield* endSessionsOf('4');
			yield* save(first);
			yield* first.expect(ended).toExist();
			yield* second.setVisible(false);
			yield* second.setVisible(true);
			yield* second.progressed;
			yield* second.click(button(`Sign in as ${nameOf('4')}`));
			yield* second.answered;

			yield* returnToTab(first);
			yield* first.expect(signIn).toBeAbsent();
			yield* first.expect(surface).toBeAbsent();
			expect(yield* client.BookingRecord({ bookingId: target.id })).toMatchObject({
				reason: 'Pitch rehearsal'
			});
		})
	));

test('another person in one tab gets nothing that was typed in the other', () =>
	run(
		Effect.gen(function* () {
			const { url, client } = yield* startDemo(few);
			const signedIn = new Map<string, string>();
			const first = yield* visit(url, { signedIn, person: '4' });
			yield* typeInto(first);
			const second = yield* visit(url, { signedIn });
			yield* second.follow('/sign-out');
			yield* chooseAndEnter(second, '5');

			const before = first.root.frames().length;
			yield* returnToTab(first);
			yield* first.expect(surface).toBeAbsent();
			const seen = first.root.frames().slice(before);
			expect(seen.filter((frame) => frame.includes('Pitch rehearsal'))).toEqual([]);
			expect(yield* client.BookingRecord({ bookingId: target.id })).toMatchObject({
				reason: target.reason
			});
		})
	));

test('a sign-out leaves a person signed in who came in another tab meanwhile', () =>
	run(
		Effect.gen(function* () {
			const store = yield* KeyValueStore.KeyValueStore;
			const tab = Layer.build(
				DemoSessions.pipe(
					Layer.provide(
						Router.memory({ routes: AppRoute, history: Router.memoryHistory('/bookings') })
					)
				)
			).pipe(Effect.map(Context.get(Sessions)));
			const first = yield* tab;
			const second = yield* tab;
			yield* first.signIn({ person: personWith('12'), token: 'first' });
			yield* second.signIn({ person: personWith('9'), token: 'second' });
			yield* first.signOut(idOf('12'));
			expect(yield* store.get('session')).toContain('second');
			const { session } = yield* SubscriptionRef.get(first.state);
			expect(session?.id).toBe('9');
		}).pipe(Effect.provide(KeyValueStore.layerMemory))
	));

const signOutTold = (answer: (token: string) => Effect.Effect<unknown, unknown>) =>
	Sessions.layer({
		person: CurrentPerson,
		ended: SessionEnded,
		home: '/overview',
		title: 'Acme admin',
		signOut: answer
	}).pipe(
		Layer.provide(Router.memory({ routes: AppRoute, history: Router.memoryHistory('/bookings') }))
	);
const personIn = ({ state }: typeof Sessions.Service) =>
	Effect.map(SubscriptionRef.get(state), ({ session }) => session?.id);

test('the server hears once of a sign-out, from the tab where the person signed out', () =>
	run(
		Effect.gen(function* () {
			const told: string[] = [];
			const tab = Effect.map(
				Layer.build(signOutTold((token) => Effect.sync(() => told.push(token)))),
				Context.get(Sessions)
			);
			const first = yield* tab;
			const second = yield* tab;
			yield* first.signIn({ person: personWith('12'), token: 'first' });
			yield* second.followStore;
			yield* first.signOut(idOf('9'));
			expect(told).toEqual([]);
			yield* first.signOut(idOf('12'));
			yield* second.followStore;
			yield* second.signOut(idOf('12'));
			yield* first.signOut(idOf('12'));
			expect(yield* personIn(second)).toBeUndefined();
			yield* Effect.sleep('20 millis');
			expect(told).toEqual(['first']);
		}).pipe(Effect.provide(KeyValueStore.layerMemory))
	));

test('a person is signed out at once, also when the server fails twice and never answers', () =>
	run(
		Effect.gen(function* () {
			const store = yield* KeyValueStore.KeyValueStore;
			let asked = 0;
			const answered = yield* Deferred.make<void>();
			const sessions = yield* Effect.map(
				Layer.build(
					signOutTold(() =>
						Effect.suspend(() => {
							asked += 1;
							return asked < 3
								? Effect.fail('away')
								: Effect.andThen(Deferred.succeed(answered, undefined), Effect.never);
						})
					)
				),
				Context.get(Sessions)
			);
			yield* sessions.signIn({ person: personWith('12'), token: 'first' });
			yield* sessions.signOut(idOf('12')).pipe(Effect.timeout('900 millis'));
			expect(yield* personIn(sessions)).toBeUndefined();
			expect(yield* store.get('session')).toBeUndefined();
			yield* Deferred.await(answered).pipe(Effect.timeout('10 seconds'));
			expect(asked).toBe(3);
		}).pipe(Effect.provide(KeyValueStore.layerMemory))
	));

test('a person is signed out although the function of the developer throws', () =>
	run(
		Effect.gen(function* () {
			const sessions = yield* Effect.map(
				Layer.build(
					signOutTold(() => {
						throw new Error('no such token');
					})
				),
				Context.get(Sessions)
			);
			yield* sessions.signIn({ person: personWith('12'), token: 'first' });
			yield* sessions.signOut(idOf('12'));
			expect(yield* personIn(sessions)).toBeUndefined();
		}).pipe(Effect.provide(KeyValueStore.layerMemory))
	));

test('a page that never lets go holds the next sign-in for a second at most', () => {
	const stuck = Layer.effect(
		Router.Router,
		Effect.map(Router.Router, (router) => ({ ...router, blocked: () => true }))
	);
	return run(
		Effect.gen(function* () {
			const sessions = yield* Sessions;
			yield* sessions.signIn({ person: personWith('12'), token: 'first' });
			yield* sessions
				.signIn({ person: personWith('9'), token: 'second' })
				.pipe(Effect.timeout('5 seconds'));
			const { session } = yield* SubscriptionRef.get(sessions.state);
			expect(session?.id).toBe('9');
		}).pipe(
			Effect.provide(
				DemoSessions.pipe(
					Layer.provide([
						KeyValueStore.layerMemory,
						stuck.pipe(
							Layer.provide(
								Router.memory({ routes: AppRoute, history: Router.memoryHistory('/bookings') })
							)
						)
					])
				)
			)
		)
	);
});

test('a person who signs in removes what others of this browser have kept', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(some);
			const store = yield* KeyValueStore.KeyValueStore;
			const left = Effect.fn(function* (person: string) {
				const session = yield* visit(url, { store, person, url: '/bookings' });
				yield* session.answered;
			}, Effect.scoped);
			yield* store.set('theme', 'dark');
			yield* left('12');
			yield* left('12');
			expect((yield* store.keys).filter((key) => key.includes('signed-in/12'))).toHaveLength(1);
			yield* left('9');
			const keys = yield* store.keys;
			expect(keys.filter((key) => key.includes('signed-in/9'))).toHaveLength(1);
			expect(keys.filter((key) => key.includes('signed-in/12'))).toEqual([]);
			expect(keys).toContain('theme');
		}).pipe(Effect.provide(KeyValueStore.layerMemory))
	));

test('a collapsed sidebar stays collapsed in this browser, whoever signs in', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const store = yield* KeyValueStore.KeyValueStore;
			const toggle = button('Toggle sidebar');
			const first = yield* visit(url, { store, person: '12' });
			yield* first.expect(toggle).toHaveAttribute('aria-expanded', 'true');
			yield* first.click(toggle);
			yield* first.follow('/sign-out');
			yield* first.settled;
			yield* chooseAndEnter(first, '9');
			yield* first.expect(toggle).toHaveAttribute('aria-expanded', 'false');

			const second = yield* visit(url, { store, person: '4' });
			yield* second.expect(toggle).toHaveAttribute('aria-expanded', 'false');
			yield* second.click(toggle);
			const third = yield* visit(url, { store, person: '4' });
			yield* third.expect(toggle).toHaveAttribute('aria-expanded', 'true');
		}).pipe(Effect.provide(KeyValueStore.layerMemory))
	));

test('signing out of a form with input asks first', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const session = yield* visit(url, { person: '4', url: `/bookings/${target.id}/edit` });
			yield* session.answered;
			yield* session.type(reason, 'Pitch rehearsal');
			yield* session.follow('/sign-out');
			yield* session.expect(Locator.text('Discard what you typed?')).toExist();
			yield* session.click(button('Keep editing'));
			yield* session.expect(reason).toHaveValue('Pitch rehearsal');
			yield* session.follow('/sign-out');
			yield* session.click(button('Discard'));
			yield* session.settled;
			yield* session.expect(Locator.inside(signIn, Locator.text('Sign in'))).toExist();
			yield* session.expect(searchField).toBeAbsent();
		})
	));

test('after a new sign-in, a closed form leaves no entry for Back', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const session = yield* visit(url, { url: `/bookings/${target.id}` });
			yield* session.answered;
			yield* session.follow('/bookings?status=confirmed');
			yield* session.answered;
			yield* session.follow('/sign-out');
			yield* session.settled;
			yield* chooseAndEnter(session, '4');
			yield* session.follow('/bookings');
			yield* session.answered;
			const before = session.history.index();
			yield* session.click(newBooking);
			yield* session.answered;
			expect(session.history.index()).toBe(before + 1);
			yield* session.click(button('Cancel'));
			yield* session.answered;
			yield* session.expect(surface).toBeAbsent();
			expect(session.history.current().url).toBe('/bookings');
			expect(session.history.index()).toBe(before);
		})
	));

test('a form with input stays when a read takes the right away, and only the person closes it', () =>
	run(
		Effect.gen(function* () {
			const { url, makeMember } = yield* startDemo(few);
			const session = yield* visit(url, { person: '4', url: '/bookings/new' });
			yield* session.answered;
			yield* session.type(reason, 'Pitch rehearsal');
			yield* makeMember('4');
			yield* returnToTab(session);
			yield* session.expect(surface).toExist();
			yield* session.expect(reason).toHaveValue('Pitch rehearsal');
			expect(session.history.current().url).toBe('/bookings/new');
			yield* closeAndDiscard(session);
			expect(session.history.current().url).toBe('/bookings');
			yield* session.expect(newBooking).toBeAbsent();
			yield* session.follow('/bookings/new');
			yield* session.answered;
			yield* session.expect(surface).toBeAbsent();
		})
	));

test('a booking of another person now is not called removed, and the text tells nothing', () =>
	run(
		Effect.gen(function* () {
			const { url, client, clientOf } = yield* startDemo(few);
			const own = few.bookings.find(({ personId }) => personId === '6') as Booking;
			const session = yield* visit(url, { person: '6', url: `/bookings/${own.id}` });
			yield* session.answered;
			yield* session.click(button('Remove'));
			const place = { bookingId: own.id, roomId: own.roomId };
			yield* client.ChangeBooking({ ...place, revision: 1, changes: { personId: '1' } });
			yield* session.click(Locator.inside(surface, button('Remove booking')));
			yield* session.answered;
			yield* session
				.expect(HtmlLocator.role('alert'))
				.toHaveText(/was not removed.*This booking is no longer available to you\./);
			yield* session.expect(Locator.inside(surface, badge)).toHaveText(new RegExp(own.status, 'i'));
			const member = yield* clientOf('6');
			const [hidden, unknown] = yield* Effect.all([
				Effect.flip(member.RemoveBooking(place)),
				Effect.flip(member.RemoveBooking({ ...place, bookingId: 'nowhere' }))
			]);
			expect(hidden).toEqual(unknown);
		})
	));

test('a refused save takes the actions without a right from the list', () =>
	run(
		Effect.gen(function* () {
			const { url, makeMember } = yield* startDemo(few);
			const session = yield* visit(url, { person: '4', url: '/rooms/new' });
			yield* session.answered;
			yield* session.type(HtmlLocator.label('Name'), 'Attic');
			yield* session.type(HtmlLocator.label('Capacity'), '2');
			yield* makeMember('4');
			yield* session.click(button('Create room'));
			yield* session.answered;
			yield* session
				.expect(HtmlLocator.role('alert'))
				.toHaveText(/was not saved.*You do not have the right to do this\./);
			expect(session.inputs('RoomActions').length).toBeGreaterThan(1);
			yield* session.click(Locator.inside(surface, Locator.text('Close')));
			yield* session.click(button('Discard'));
			yield* session.answered;
			yield* session.expect(button('New room')).toBeAbsent();
		})
	));

test('an open booking follows what somebody else does, without a second read of the start', () =>
	run(
		Effect.gen(function* () {
			const requested = few.bookings.find(({ status }) => status === 'requested') as Booking;
			const { url, client } = yield* startDemo(few);
			const session = yield* visit(url, { url: `/bookings/${requested.id}` });
			yield* session.answered;
			yield* session.streamed;
			expect(session.watched).toEqual([requested.id]);
			expect(session.inputs('BookingRecord')).toHaveLength(1);
			yield* session.expect(badge).toHaveText('Requested');
			const { id: bookingId, roomId } = requested;
			yield* client.ConfirmBooking({ bookingId, roomId });
			yield* session.streamed;
			yield* session.expect(badge).toHaveText('Confirmed');
			yield* session.expect(button('Confirm')).toBeAbsent();
			expect(session.inputs('BookingRecord')).toHaveLength(1);

			yield* session.follow('/bookings');
			yield* session.answered;
			yield* client.CancelBooking({ bookingId, roomId });
			yield* session.streamed;
			expect(session.inputs('BookingRecord')).toEqual([]);
		})
	));

test('a hidden tab follows nothing, and shows what changed once it is back', () =>
	run(
		Effect.gen(function* () {
			const requested = few.bookings.find(({ status }) => status === 'requested') as Booking;
			const { url, client } = yield* startDemo(few);
			const session = yield* visit(url, { url: `/bookings/${requested.id}` });
			yield* session.answered;
			yield* session.streamed;
			session.inputs('BookingRecord');
			yield* session.setVisible(false);
			yield* session.streamed;
			yield* session.setVisible(true);
			yield* session.streamed;
			expect(session.inputs('BookingRecord')).toHaveLength(1);

			yield* session.setVisible(false);
			yield* session.streamed;
			const { id: bookingId, roomId } = requested;
			yield* client.ConfirmBooking({ bookingId, roomId });
			yield* session.streamed;
			expect(session.inputs('BookingRecord')).toEqual([]);

			yield* session.setVisible(true);
			yield* session.streamed;
			yield* session.expect(badge).toHaveText('Confirmed');
			yield* client.CancelBooking({ bookingId, roomId });
			yield* session.streamed;
			yield* session.expect(badge).toHaveText('Canceled');
		})
	));

test('a booking opened in a hidden tab is followed from the moment the tab is shown', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const session = yield* visit(url);
			yield* session.answered;
			yield* session.setVisible(false);
			yield* session.follow(`/bookings/${target.id}`);
			yield* session.answered;
			yield* session.streamed;
			yield* session.expect(heading).toHaveText(target.code);
			expect(session.watched).toEqual([]);
			yield* session.setVisible(true);
			yield* session.streamed;
			expect(session.watched).toEqual([target.id]);
		})
	));

test('a change of their own is read once, also while the booking is followed', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const session = yield* visit(url, { url: `/bookings/${target.id}/edit` });
			yield* session.answered;
			yield* session.streamed;
			session.inputs('BookingRecord');
			yield* session.type(reason, 'Pitch rehearsal');
			yield* session.click(button('Save'));
			yield* session.answered;
			yield* session.streamed;
			expect(session.inputs('BookingRecord')).toHaveLength(1);
			yield* session.expect(surface).toBeAbsent();
			yield* session.expect(Locator.text('Pitch rehearsal')).toExist();
		})
	));

test('a session that ends while a booking is followed asks once, and then follows again', () =>
	run(
		Effect.gen(function* () {
			const { url, client, endSessionsOf, cut, restore } = yield* startDemo(few);
			const session = yield* visit(url, { person: '4', url: `/bookings/${target.id}` });
			yield* session.answered;
			yield* session.streamed;
			yield* cut;
			yield* endSessionsOf('4');
			yield* restore;
			yield* session.streamed;
			yield* session.wait('2 seconds');
			yield* session.streamed;
			yield* session.expect(ended).toExist();
			const tries = session.watched.length;
			yield* session.wait('2 seconds');
			yield* session.streamed;
			expect(session.watched).toHaveLength(tries);

			yield* session.click(button(`Sign in as ${nameOf('4')}`));
			yield* session.answered;
			yield* session.streamed;
			yield* session.expect(signIn).toBeAbsent();
			yield* session.expect(heading).toHaveText(target.code);
			const { id: bookingId, roomId } = target;
			yield* client.CancelBooking({ bookingId, roomId });
			yield* session.streamed;
			yield* session.expect(badge).toHaveText('Canceled');
		})
	));

test('after a withdrawn right the chosen person and their teams stay on offer, and the save says why', () =>
	run(
		Effect.gen(function* () {
			const { url, makeMember } = yield* startDemo(few);
			const session = yield* visit(url, { person: '4', url: '/bookings/new' });
			yield* session.answered;
			const picker = (name: string) => HtmlLocator.role('combobox', { name });
			const pick = (label: string, option: string) =>
				Effect.andThen(
					session.click(picker(label)),
					session.click(HtmlLocator.role('option', { name: option }))
				);
			const offered = () => session.root.all(HtmlLocator.role('option')).map(Locator.textOf);
			const chosen = set.persons.find(
				({ teamIds }) => teamIds.length > 2
			) as (typeof set.persons)[0];
			const teams = chosen.teamIds.map(
				(id) => set.teams.find((team) => team.id === id)?.name ?? ''
			);
			yield* pick('Room', set.rooms[0]?.name ?? '');
			yield* pick('Person', chosen.name);
			yield* session.type(input('Start'), toInput(target.end + HOUR));
			yield* session.type(input('End'), toInput(target.end + 2 * HOUR));
			yield* makeMember('4');

			yield* session.click(picker('Person'));
			expect(offered()).toEqual([
				expect.stringContaining(nameOf('4')),
				expect.stringContaining(chosen.name)
			]);
			yield* session.click(HtmlLocator.role('option', { name: chosen.name }));
			yield* session.click(picker('Team'));
			expect(offered()).toEqual(teams);
			yield* session.click(HtmlLocator.role('option', { name: teams[1] ?? '' }));
			yield* session.click(button('Create booking'));
			yield* session.answered;
			expect(alertsIn(session)).toContainEqual(
				expect.stringMatching(/was not saved.*You do not have the right to do this\./)
			);
			yield* session.expect(picker('Person')).toHaveText(new RegExp(chosen.name));
			yield* session.expect(picker('Team')).toHaveText(teams[1] ?? '');
		})
	));

test.each([
	['removed', 'answered'],
	['changed', 'answered'],
	['changed', 'cut off']
])('the form of a booking that somebody %s waits for a current answer, here %s', (what, server) =>
	run(
		Effect.gen(function* () {
			const { url, client, cut, restore } = yield* startDemo(few);
			const { id: bookingId, roomId, revision } = target;
			const session = yield* visit(url, { url: `/bookings/${bookingId}` });
			yield* session.answered;
			yield* session.follow('/bookings');
			yield* session.answered;
			const changes = { code: 'BK-900' };
			yield* what === 'removed'
				? client.RemoveBooking({ bookingId, roomId })
				: client.ChangeBooking({ bookingId, roomId, revision, changes });
			yield* session.wait('10 minutes');
			yield* session.answered;
			if (server === 'cut off') yield* cut;
			yield* session.hold();
			yield* session.follow(`/bookings/${bookingId}/edit`);
			yield* session.wait('1 second');
			yield* session.expect(surface).toBeAbsent();
			yield* session.release;
			yield* session.progressed;
			if (server === 'cut off') {
				yield* session.expect(surface).toBeAbsent();
				yield* restore;
				yield* session.wait('2 seconds');
			}
			yield* session.answered;
			if (what === 'removed') {
				yield* session.expect(surface).toBeAbsent();
				expect(session.history.current().url).toBe(`/bookings/${bookingId}`);
			} else yield* session.expect(HtmlLocator.label('Code (optional)')).toHaveValue('BK-900');
		})
	)
);

test('Back to the form of a booking that somebody removed opens no form, also before the answer', () =>
	run(
		Effect.gen(function* () {
			const { url, client } = yield* startDemo(few);
			const session = yield* visit(url, { url: `/bookings/${target.id}/edit` });
			yield* session.answered;
			yield* session.expect(surface).toExist();
			yield* session.follow('/bookings');
			yield* session.answered;
			yield* client.RemoveBooking({ bookingId: target.id, roomId: target.roomId });
			yield* session.wait('10 minutes');
			yield* session.answered;
			yield* session.hold();
			session.history.go(-1);
			yield* session.settled;
			yield* session.expect(surface).toBeAbsent();
			yield* session.answered;
			yield* session.expect(surface).toBeAbsent();
			expect(session.history.current().url).toBe('/bookings');
		})
	));

test('a kept list says that it may be old while the server does not answer', () =>
	run(
		Effect.gen(function* () {
			const { url, client, cut, restore } = yield* startDemo(few);
			const notice = Locator.text('The list may not be up to date. Trying again.', {
				exact: false
			});
			const session = yield* visit(url);
			yield* session.answered;
			yield* session.follow('/rooms');
			yield* session.answered;
			yield* client.RemoveBooking({ bookingId: target.id, roomId: target.roomId });
			yield* session.wait('10 minutes');
			yield* session.answered;
			yield* cut;
			yield* session.follow('/bookings');
			yield* session.progressed;
			expect(session.codes()).toContain(target.id);
			yield* session.expect(notice).toExist();
			yield* restore;
			yield* session.wait('2 seconds');
			yield* session.answered;
			yield* session.expect(notice).toBeAbsent();
			expect(session.codes()).not.toContain(target.id);
		})
	));

test('a kept page of a record says that it may be old while the server does not answer', () =>
	run(
		Effect.gen(function* () {
			const { url, client, cut, restore } = yield* startDemo(few);
			const notice = Locator.text('This page may not be up to date. Trying again.', {
				exact: false
			});
			const session = yield* visit(url, { url: `/bookings/${target.id}` });
			yield* session.answered;
			yield* session.expect(notice).toBeAbsent();
			yield* session.follow('/rooms');
			yield* session.answered;
			yield* client.RemoveBooking({ bookingId: target.id, roomId: target.roomId });
			yield* session.wait('10 minutes');
			yield* session.answered;
			yield* cut;
			yield* session.follow(`/bookings/${target.id}`);
			yield* session.progressed;
			yield* session.expect(HtmlLocator.role('heading', { level: 1 })).toHaveText(target.code);
			yield* session.expect(notice).toExist();
			yield* restore;
			yield* session.wait('2 seconds');
			yield* session.answered;
			yield* session.expect(notice).toBeAbsent();
			yield* session.expect(Locator.text('Removed')).toExist();
		})
	));
