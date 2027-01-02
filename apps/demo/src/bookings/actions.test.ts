import * as Effect from 'effect/Effect';
import * as Latch from 'effect/Latch';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { expect, test } from 'vitest';
import type { Booking, BookingStatus } from '../booking.ts';
import { generateRecords } from '../testing/records.ts';
import { button, searchField, surface, visit } from '../testing/app.ts';
import { startDemo } from '../testing/server.ts';

const { set } = Effect.runSync(generateRecords());
const few = { ...set, bookings: set.bookings.slice(0, 8) };

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

const bookingWith = (status: BookingStatus) =>
	few.bookings.find((booking) => booking.status === status) as Booking;
const requested = bookingWith('requested');
const confirmed = bookingWith('confirmed');
const declined = bookingWith('declined');
const nameOf = (id: string) => set.persons.find((person) => person.id === id)?.name ?? '';
const pageOf = ({ id }: Booking) => `/bookings/${id}`;
const reason = HtmlLocator.label('Reason');
const actionsOnPage = HtmlLocator.role('group', { name: 'Actions' });
const heading = HtmlLocator.role('heading', { level: 1 });
const refusal = (text: string) =>
	Locator.inside(HtmlLocator.role('alert'), Locator.text(text, { exact: false }));
const question = HtmlLocator.role('alertdialog');
const STATUS = /Requested|Confirmed|Declined|Canceled/;

type Session = Effect.Success<ReturnType<typeof visit>>;

const statusesShown = (session: Session, { code }: Booking, from: number) =>
	session.root
		.frames()
		.slice(from)
		.map((frame) => STATUS.exec(frame.slice(frame.indexOf(code)))?.[0])
		.filter((status, index, all) => status !== all[index - 1]);

test('a page loaded on intent paints before the answer to the click', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const session = yield* visit(url);
			yield* session.answered;
			yield* session.point(pageOf(requested));
			yield* session.answered;
			yield* session.hold();
			yield* session.follow(pageOf(requested));
			yield* session.expect(heading).toHaveText(requested.code);
			yield* session.answered;
		})
	));

test('the page shows the fields and who did what', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const session = yield* visit(url, { url: pageOf(declined) });
			yield* session.answered;
			for (const text of [
				set.rooms.find(({ id }) => id === declined.roomId)?.name ?? '',
				set.teams.find(({ id }) => id === declined.teamId)?.name ?? '',
				declined.reason
			])
				yield* session.expect(Locator.text(text)).toExist();
			const entries = session.root
				.all(Locator.inside(Locator.tag('ol'), Locator.tag('li')))
				.map(Locator.textOf)
				.filter((text) => text.includes(','));
			expect(entries).toHaveLength(2);
			expect(entries[0]).toMatch(/Declined.*closed for repairs/);
			expect(entries[1]).toContain(`${nameOf(declined.personId)}Requested`);
		})
	));

const narrowingsOf = ({ roomId, personId, teamId }: Booking) =>
	[
		set.rooms.find(({ id }) => id === roomId),
		set.persons.find(({ id }) => id === personId),
		set.teams.find(({ id }) => id === teamId)
	].map((record) => `Only ${record?.name}`);

test('the page and the menu of the row offer the actions of the status', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			for (const [booking, offered] of [
				[requested, ['Confirm', 'Decline', 'Repeat', 'Edit', 'Remove']],
				[confirmed, ['Cancel booking', 'Repeat', 'Resend code', 'Edit', 'Remove']],
				[declined, ['Confirm', 'Edit', 'Remove']]
			] as const) {
				const session = yield* visit(url);
				yield* session.answered;
				yield* session.click(button(`Actions for ${booking.code}`));
				expect(session.root.all(HtmlLocator.role('menuitem')).map(Locator.textOf)).toEqual([
					...offered,
					...narrowingsOf(booking)
				]);
				yield* session.follow(pageOf(booking));
				yield* session.answered;
				const buttons = session.root
					.all(Locator.inside(actionsOnPage, Locator.tag('button')))
					.map(Locator.textOf)
					.filter((text) => text !== '');
				expect(buttons).toEqual(offered);
			}
		})
	));

test('a dialog closes only after the answer, and the row shows nothing before it', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const session = yield* visit(url);
			yield* session.answered;
			yield* session.pick(requested.id, 'Confirm');
			yield* session.hold(['ConfirmBooking']);
			yield* session.click(button('Confirm booking'));
			yield* session.progressed;
			yield* session.expect(surface).toExist();
			expect(session.rowOf(requested.id)).toContain('Requested');
			yield* session.answered;
			yield* session.expect(surface).toBeAbsent();
			expect(session.rowOf(requested.id)).toContain('Confirmed');
		})
	));

test('a booking confirmed by another session refuses the open dialog with the reason', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const a = yield* visit(url, { person: '4', url: pageOf(requested) });
			const b = yield* visit(url, { person: '5', url: pageOf(requested) });
			yield* a.answered;
			yield* b.answered;
			yield* b.click(button('Confirm'));
			yield* a.click(button('Confirm'));
			yield* a.click(button('Confirm booking'));
			yield* a.answered;
			yield* a.expect(surface).toBeAbsent();

			yield* b.click(button('Confirm booking'));
			yield* b.answered;
			yield* b.expect(surface).toExist();
			yield* b.expect(refusal(`${requested.code} is already confirmed`)).toExist();
			yield* b.expect(refusal(`${nameOf('4')} confirmed it at `)).toExist();
			yield* b.expect(Locator.inside(surface, Locator.text('Confirmed'))).toExist();
			yield* b.expect(button('Confirm booking')).toBeAbsent();
		})
	));

test('a refused Decline keeps the typed reason', () =>
	run(
		Effect.gen(function* () {
			const { url, client } = yield* startDemo(few);
			const session = yield* visit(url, { url: pageOf(requested) });
			yield* session.answered;
			yield* session.click(button('Decline'));
			yield* session.type(reason, 'The heating is broken.');
			yield* client.RemoveBooking({ bookingId: requested.id, roomId: requested.roomId });
			yield* session.click(button('Decline booking'));
			yield* session.answered;
			yield* session.expect(refusal(`${requested.code} was not declined`)).toExist();
			yield* session.expect(refusal(`${nameOf('1')} removed it at `)).toExist();
			yield* session.expect(reason).toHaveValue('The heating is broken.');
		})
	));

test('an action does not compare what is typed with the record', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const session = yield* visit(url, { url: pageOf(requested) });
			yield* session.answered;
			yield* session.click(button('Decline'));
			yield* session.type(reason, 'The heating is broken.');
			yield* session.expect(surface).toExist();
			yield* session.expect(Locator.text('Was empty', { exact: false })).toBeAbsent();
		})
	));

test('Decline asks for a reason, and the history shows it with the person', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const session = yield* visit(url, { person: '7', url: pageOf(requested) });
			yield* session.answered;
			yield* session.click(button('Decline'));
			yield* session.click(button('Decline booking'));
			yield* session.expect(HtmlLocator.role('alert')).toHaveText('Enter a reason.');
			expect(session.commandIds('DeclineBooking')).toEqual([]);
			yield* session.type(reason, ' The heating is broken. ');
			yield* session.click(button('Decline booking'));
			yield* session.answered;
			yield* session.expect(surface).toBeAbsent();
			yield* session
				.expect(Locator.text(`${nameOf('7')}DeclinedThe heating is broken.`, { exact: false }))
				.toExist();
		})
	));

const confirmBehindTheList = (query: 'BookingPage' | 'BookingPageWithoutWait') =>
	run(
		Effect.gen(function* () {
			const { url, rows, nextRead } = yield* startDemo(few);
			const session = yield* visit(url, { renamed: { BookingPage: query } });
			yield* session.answered;
			const from = session.root.frames().length;
			yield* Latch.close(rows);
			yield* session.pick(requested.id, 'Confirm');
			const read = yield* nextRead(query);
			yield* session.click(button('Confirm booking'));
			yield* session.until(read.waitsOrAnswered);
			yield* session.settled;
			yield* Latch.open(rows);
			yield* session.answered;
			return statusesShown(session, requested, from);
		})
	);

test('with the projection held, the changed row never shows its earlier value', async () => {
	expect(await confirmBehindTheList('BookingPage')).toEqual(['Requested', 'Confirmed']);
});

test('the same run with a query that lacks waitsFor shows the earlier value', async () => {
	const shown = await confirmBehindTheList('BookingPageWithoutWait');
	expect(shown.slice(0, 3)).toEqual(['Requested', 'Confirmed', 'Requested']);
});

test('one dropped reply ends in one commit, and nothing reads as saved before the answer', () =>
	run(
		Effect.gen(function* () {
			const demo = yield* startDemo(few);
			const session = yield* visit(demo.url);
			yield* session.answered;
			yield* demo.dropReplyTo('ConfirmBooking');
			yield* session.pick(requested.id, 'Confirm');
			yield* session.click(button('Confirm booking'));
			yield* session.progressed;
			yield* session.expect(surface).toExist();
			expect(session.rowOf(requested.id)).toContain('Requested');
			yield* session.expect(HtmlLocator.role('alert')).toBeAbsent();

			yield* session.wait('1 second');
			yield* session.answered;
			yield* session.expect(surface).toBeAbsent();
			expect(session.rowOf(requested.id)).toContain('Confirmed');
			const [first, ...resent] = session.commandIds('ConfirmBooking');
			expect(resent).toEqual([first]);
			const record = yield* demo.client.BookingRecord({ bookingId: requested.id });
			expect(record?.history.map(({ event }) => event)).toEqual(['confirmed', 'requested']);
		})
	));

test('without any answer the dialog keeps the input and sends it again under the same id', () =>
	run(
		Effect.gen(function* () {
			const demo = yield* startDemo(few);
			const session = yield* visit(demo.url, { url: pageOf(requested) });
			yield* session.answered;
			yield* session.click(button('Decline'));
			yield* session.type(reason, 'The heating is broken.');
			yield* demo.cut;
			yield* session.click(button('Decline booking'));
			yield* session.wait('2 seconds');
			yield* session.expect(Locator.text('No answer yet')).toExist();
			yield* Effect.andThen(session.progressed, session.wait('2 seconds')).pipe(
				Effect.repeat({ times: 3 })
			);
			yield* session.progressed;
			yield* session.expect(Locator.text('No answer from the server')).toExist();
			yield* session.expect(reason).toHaveValue('The heating is broken.');
			expect(session.commandIds('DeclineBooking')).toHaveLength(4);

			yield* demo.restore;
			yield* session.click(button('Send again'));
			yield* session.answered;
			yield* session.expect(surface).toBeAbsent();
			expect(new Set(session.commandIds('DeclineBooking')).size).toBe(1);
			yield* session.expect(Locator.text('The heating is broken.')).toExist();
		})
	));

test('a connection cut after the receipt shows the change as saved and the list as behind', () =>
	run(
		Effect.gen(function* () {
			const demo = yield* startDemo(few);
			const session = yield* visit(demo.url);
			yield* session.answered;
			const notice = Locator.text('Saved. The list is not up to date yet.', { exact: false });
			yield* session.hold();
			yield* session.pick(requested.id, 'Confirm');
			yield* session.click(button('Confirm booking'));
			yield* session.progressed;
			yield* demo.cut;
			yield* session.answered;
			yield* session.expect(surface).toBeAbsent();
			expect(session.rowOf(requested.id)).toContain('Confirmed');
			yield* session.expect(notice).toExist();

			yield* demo.restore;
			yield* session.wait('2 seconds');
			yield* session.answered;
			yield* session.expect(notice).toBeAbsent();
			expect(session.rowOf(requested.id)).toContain('Confirmed');
			expect(session.commandIds('ConfirmBooking')).toHaveLength(1);
		})
	));

test('a confirmed booking offers its next action before the list answers', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const session = yield* visit(url);
			yield* session.answered;
			yield* session.hold();
			yield* session.pick(requested.id, 'Confirm');
			yield* session.click(button('Confirm booking'));
			yield* session.progressed;
			yield* session.click(button(`Actions for ${requested.code}`));
			expect(session.root.all(HtmlLocator.role('menuitem')).map(Locator.textOf)).toEqual([
				'Cancel booking',
				'Repeat',
				'Resend code',
				'Edit',
				'Remove',
				...narrowingsOf(requested)
			]);
			yield* session.answered;
		})
	));

test('a booking removed by one session leaves the list of another that returns to its tab', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const a = yield* visit(url);
			const b = yield* visit(url);
			yield* a.answered;
			yield* b.answered;
			yield* a.pick(confirmed.id, 'Remove');
			for (const lost of [confirmed.code, nameOf(confirmed.personId), 'You cannot undo this.'])
				yield* a.expect(Locator.inside(surface, Locator.text(lost, { exact: false }))).toExist();
			yield* a.click(button('Remove booking'));
			yield* a.answered;
			expect(a.rowOf(confirmed.id)).toBeUndefined();
			expect(b.rowOf(confirmed.id)).toBeDefined();
			yield* b.setVisible(false);
			yield* b.setVisible(true);
			yield* b.answered;
			expect(b.rowOf(confirmed.id)).toBeUndefined();

			yield* b.follow(pageOf(confirmed));
			yield* b.answered;
			yield* b.expect(heading).toHaveText(confirmed.code);
			yield* b.expect(Locator.text(`${nameOf('1')}Removed`, { exact: false })).toExist();
			yield* b.expect(actionsOnPage).toBeAbsent();
		})
	));

test('removing the only booking of the last page leads to the page before it', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo({ ...set, bookings: set.bookings.slice(0, 26) });
			const session = yield* visit(url, { url: pageOf(requested) });
			yield* session.follow('/bookings');
			yield* session.answered;
			yield* session.click(button('Go to next page'));
			yield* session.answered;
			expect(session.codes()).toEqual(['26']);
			yield* session.pick('26', 'Remove');
			yield* session.click(button('Remove booking'));
			yield* session.answered;
			expect(session.codes()).toHaveLength(25);
			yield* session.expect(Locator.text('Page 1 of 1')).toExist();
			expect(session.history.current().url).toBe('/bookings');

			session.history.go(-1);
			yield* session.answered;
			expect(session.codes()).toHaveLength(25);
			session.history.go(-1);
			yield* session.answered;
			yield* session.expect(heading).toHaveText(requested.code);
		})
	));

test('Keep booking closes the dialog of Cancel booking and sends nothing', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const session = yield* visit(url, { url: pageOf(confirmed) });
			yield* session.answered;
			yield* session.click(button('Cancel booking'));
			yield* session.expect(surface).toExist();
			yield* session.click(button('Keep booking'));
			yield* session.expect(surface).toBeAbsent();
			yield* session.answered;
			expect(session.commandIds('CancelBooking')).toEqual([]);
			yield* session.expect(button('Cancel booking')).toExist();
		})
	));

test('leaving with typed text asks first, and Discard follows the link', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const session = yield* visit(url, { url: pageOf(requested) });
			yield* session.answered;
			yield* session.click(button('Decline'));
			yield* session.type(reason, 'The heating');
			yield* session.follow('/bookings');
			yield* session.expect(question).toExist();
			yield* session.click(button('Keep editing'));
			yield* session.expect(question).toBeAbsent();
			yield* session.expect(reason).toHaveValue('The heating');
			yield* session.follow('/bookings');
			yield* session.click(button('Discard'));
			yield* session.answered;
			yield* session.expect(searchField).toExist();
			yield* session.expect(surface).toBeAbsent();
		})
	));
