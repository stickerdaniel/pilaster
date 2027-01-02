import * as Effect from 'effect/Effect';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { expect, test } from 'vitest';
import { generateRecords } from '../testing/records.ts';
import { badge, button, surface, visit } from '../testing/app.ts';
import { startDemo } from '../testing/server.ts';

const { set, manifest } = Effect.runSync(generateRecords());
const few = { ...set, bookings: set.bookings.slice(0, 8) };

const OFFICE = '1';
const RECEPTION = '10';
const MEMBER = '6';

const byName = set.rooms.toSorted((a, b) => (a.name < b.name ? -1 : 1));
const quiet = byName.find(({ icom }) => !icom) as (typeof byName)[number];
const ringing = byName.find(({ icom }) => icom) as (typeof byName)[number];
const onlyItsLocation = ({ locationId }: (typeof byName)[number]) => {
	const location = set.locations.find(({ id }) => id === locationId);
	return `Only ${location?.name} (${location?.slug})`;
};
const NOTHING_HELD = '0 bookings in 7 days, day by day: 0, 0, 0, 0, 0, 0, 0';
const NO_REPAIRS = '0';
const WEBSITE = 'Room on the website (opens in a new tab)';
const pageOf = ({ id }: { readonly id: string }) => `/rooms/${id}`;

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

type Session = Effect.Success<ReturnType<typeof visit>>;

const heading = HtmlLocator.role('heading', { level: 1 });
const actionsOnPage = HtmlLocator.role('group', { name: 'Actions' });
const input = (label: string) => HtmlLocator.label(label);
const link = (name: string) => HtmlLocator.role('link', { name });
const intercom = HtmlLocator.role('checkbox', { name: 'Intercom' });
const shown = (text: string) => Locator.text(text, { exact: false });
const alerts = (session: Session) =>
	session.root.all(HtmlLocator.role('alert')).map(Locator.textOf);
const headers = (session: Session) =>
	session.root.all(HtmlLocator.role('columnheader')).map(Locator.textOf);
const rowOf = (session: Session, name: string) =>
	session.rows().find((text) => text.startsWith(name));
const menuOf = Effect.fn(function* (session: Session, name: string) {
	yield* session.click(button(`Actions for ${name}`));
	return session.root.all(HtmlLocator.role('menuitem'));
});

test('one definition and one source give a list with search, filters, sorts and pages', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const session = yield* visit(url);
			yield* session.answered;
			yield* session.expect(link('Rooms')).toHaveAttribute('href', '/rooms');
			yield* session.follow('/rooms');
			yield* session.answered;
			yield* session.expect(heading).toHaveText('Rooms');
			yield* session.expect(link('Rooms')).toHaveAttribute('aria-current', 'page');
			yield* session.expect(shown('35 rooms')).toExist();
			expect(headers(session)).toEqual([
				'',
				'Name',
				'Open repairs',
				'Bookings held, last 7 days',
				'Capacity',
				'Intercom',
				'Coins per hour',
				'Type',
				'Longest booking',
				'Status',
				'Actions'
			]);
			expect(session.rows().map((text) => text.slice(0, 5))).toEqual(
				byName.slice(0, 25).map(({ name }) => name.slice(0, 5))
			);
			yield* session.click(button('Go to next page'));
			yield* session.answered;
			expect(session.rows()).toHaveLength(10);

			yield* session.type(input('Search rooms'), manifest.R3.term);
			yield* session.wait('300 millis');
			yield* session.answered;
			expect(session.rows()).toHaveLength(3);

			yield* session.follow('/rooms?icom=true&sort=capacity.desc');
			yield* session.answered;
			const ringing = set.rooms.filter(({ icom }) => icom);
			expect(session.rows()).toHaveLength(ringing.length);
			expect(session.rows()[0]).toContain(
				ringing.toSorted((a, b) => b.capacity - a.capacity || (a.id < b.id ? 1 : -1))[0]?.name
			);
			yield* session.click(button('Clear all'));
			yield* session.answered;
			yield* session.expect(shown('35 rooms')).toExist();
		})
	));

test('a room is created, changed and closed, and page, list and history follow', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const session = yield* visit(url, { url: '/rooms' });
			yield* session.answered;
			yield* session.click(button('New room'));
			yield* session.click(button('Create room'));
			expect(alerts(session)).toEqual(['Enter a name.', 'Enter a capacity.']);
			yield* session.type(input('Name'), ' Attic ');
			yield* session.type(input('Capacity'), '2.5');
			yield* session.click(button('Create room'));
			expect(alerts(session)).toEqual(['Enter a whole number.']);
			yield* session.type(input('Capacity'), '501');
			yield* session.click(button('Create room'));
			expect(alerts(session)).toEqual(['Enter a whole number from 1 to 500.']);
			yield* session.type(input('Capacity'), '2');
			yield* session.click(button('Create room'));
			yield* session.answered;
			yield* session.expect(surface).toBeAbsent();
			yield* session.expect(shown('Attic created')).toExist();
			yield* session.expect(heading).toHaveText('Attic');
			yield* Effect.sync(() => session.history.go(-1));
			yield* session.answered;
			expect(rowOf(session, 'Attic')).toContain(
				`Attic${NO_REPAIRS}${NOTHING_HELD}2No-Meeting room1 dOpen`
			);
			expect((yield* menuOf(session, 'Attic')).map(Locator.textOf)).toEqual([
				'Calendar link',
				'Close room',
				'Edit',
				'Duplicate',
				WEBSITE
			]);

			const id = session.root
				.all(link('Attic'))
				.flatMap((node) => ('attrs' in node ? [String(node.attrs?.['href'])] : []));
			yield* session.follow(id[0] ?? '');
			yield* session.answered;
			yield* session.expect(heading).toHaveText('Attic');
			yield* session.click(button('Edit'));
			yield* session.type(input('Coins per hour (optional)'), '7');
			yield* session.type(input('Notes (optional)'), 'Mind your head.');
			yield* session.expect(shown('2 unsaved changes')).toExist();
			yield* session.click(button('Save'));
			yield* session.answered;
			yield* session.expect(shown('Attic saved')).toExist();
			yield* session.expect(shown('Coins per hour - →changed to 7')).toExist();

			yield* session.click(button('Close room'));
			yield* session.expect(shown('Close Attic')).toExist();
			yield* session.expect(button('Keep open')).toExist();
			yield* session.click(Locator.inside(surface, button('Close room')));
			yield* session.answered;
			yield* session.expect(shown('Attic closed')).toExist();
			yield* session.expect(badge).toHaveText('Closed');
			yield* session.expect(Locator.inside(actionsOnPage, button('Close room'))).toBeAbsent();
			yield* session.follow('/rooms');
			yield* session.answered;
			expect(rowOf(session, 'Attic')).toContain(
				`Attic${NO_REPAIRS}${NOTHING_HELD}2No7Meeting room1 dClosed`
			);
			expect((yield* menuOf(session, 'Attic')).map(Locator.textOf)).toEqual([
				'Calendar link',
				'Edit',
				'Duplicate',
				WEBSITE
			]);
		})
	));

test('a long text in the history is shortened, and one button shows it in full and back', () =>
	run(
		Effect.gen(function* () {
			const { url, client } = yield* startDemo(few);
			const before = quiet.notes;
			const notes = `The heating is broken until Friday. ${'Please take another room. '.repeat(12)}The end.`;
			yield* client.ChangeRoom({ roomId: quiet.id, changes: { notes, capacity: 24 } });
			yield* client.ChangeRoom({ roomId: quiet.id, changes: { capacity: 25 } });
			const session = yield* visit(url, { url: pageOf(quiet) });
			yield* session.answered;
			const entries = () =>
				session.root
					.all(Locator.inside(Locator.tag('section'), Locator.tag('li')))
					.map(Locator.textOf);
			const all = HtmlLocator.role('button', { name: /^Show all/ });
			const [latest = '', long = ''] = entries();
			expect(latest).toContain('Capacity 24 →changed to 25');
			expect(latest).not.toContain('Show all');
			expect(long).toContain(`Notes ${before || '-'}`);
			expect(long).toContain('The heating is broken until Friday. Please take another...');
			expect(long).not.toContain('The end.');
			yield* session.expect(all).toHaveCount(1);
			yield* session.expect(all).toHaveAttribute('aria-expanded', 'false');
			yield* session.click(all);
			expect(entries()[1]).toContain(notes);
			const less = HtmlLocator.role('button', { name: /^Show less/ });
			yield* session.expect(less).toHaveAttribute('aria-expanded', 'true');
			yield* session.click(less);
			expect(entries()[1]).toBe(long);
		})
	));

test('a long history starts with its newest entries, and one button shows all and back', () =>
	run(
		Effect.gen(function* () {
			const { url, client } = yield* startDemo(few);
			const change = (capacity: number) =>
				client.ChangeRoom({ roomId: quiet.id, changes: { capacity } });
			const open = Effect.fn(function* () {
				const session = yield* visit(url, { url: pageOf(quiet) });
				yield* session.answered;
				const entries = () =>
					session.root
						.all(Locator.inside(Locator.tag('section'), Locator.tag('li')))
						.map((entry) => /changed to \d+|Added/.exec(Locator.textOf(entry))?.[0]);
				return { session, entries };
			});
			const all = HtmlLocator.role('button', { name: /^Show all \d+ entries$/ });
			yield* Effect.forEach([21, 22, 23], change);
			const short = yield* open();
			expect(short.entries()).toEqual(['changed to 23', 'changed to 22', 'changed to 21', 'Added']);
			yield* short.session.expect(all).toBeAbsent();
			yield* change(24);
			const { session, entries } = yield* open();
			const newest = ['changed to 24', 'changed to 23', 'changed to 22'];
			expect(entries()).toEqual(newest);
			yield* session.click(all);
			expect(entries()).toEqual([...newest, 'changed to 21', 'Added']);
			const fewer = HtmlLocator.role('button', { name: 'Show fewer entries' });
			yield* session.expect(fewer).toHaveAttribute('aria-expanded', 'true');
			yield* session.click(fewer);
			expect(entries()).toEqual(newest);
		})
	));

test('a blocked action stays in menu and page with its reason, and does not open', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const reason = 'The intercom rings in this room. Move it first, then untick Intercom.';
			const session = yield* visit(url, { url: '/rooms' });
			yield* session.answered;
			const items = yield* menuOf(session, ringing.name);
			expect(items.map(Locator.textOf)).toEqual([
				'Calendar link',
				`Close room${reason}`,
				'Edit',
				'Duplicate',
				WEBSITE,
				onlyItsLocation(ringing)
			]);
			yield* session
				.expect(HtmlLocator.role('menuitem', { name: /^Close room/ }))
				.toHaveAttribute('aria-disabled', 'true');

			yield* session.follow(pageOf(ringing));
			yield* session.answered;
			const close = Locator.inside(actionsOnPage, button('Close room'));
			yield* session.expect(close).toHaveAttribute('aria-disabled', 'true');
			yield* session.expect(Locator.inside(actionsOnPage, shown(reason))).toExist();

			yield* session.click(button('Edit'));
			yield* session.click(intercom);
			yield* session.click(button('Save'));
			yield* session.answered;
			yield* session.expect(shown(reason)).toBeAbsent();
			yield* session.click(close);
			yield* session.expect(surface).toExist();
		})
	));

test('a person without the right sees no entry, and the address says no once', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const own = few.bookings.find(({ personId }) => personId === MEMBER);
			const session = yield* visit(url, { person: MEMBER, url: `/bookings/${own?.id}` });
			yield* session.answered;
			yield* session.expect(link('Bookings')).toExist();
			yield* session.expect(link('Rooms')).toBeAbsent();
			const room = set.rooms.find(({ id }) => id === own?.roomId);
			yield* session.expect(shown(room?.name ?? '')).toExist();
			yield* session.expect(link(room?.name ?? '')).toBeAbsent();

			for (const [address, text] of [
				['/rooms', 'You do not have the right to see rooms.'],
				[pageOf(quiet), 'You do not have the right to see this room.']
			] as const) {
				yield* session.follow(address);
				yield* session.answered;
				yield* session.expect(shown(text)).toExist();
				yield* session.expect(shown('Trying again')).toBeAbsent();
			}
		})
	));

test('a right that only the server has withdrawn ends in the same text and no second try', () =>
	run(
		Effect.gen(function* () {
			const { url, makeMember } = yield* startDemo(few);
			yield* makeMember('4');
			const session = yield* visit(url, { person: '4', url: '/rooms' });
			yield* session.answered;
			yield* session.expect(shown('You do not have the right to see rooms.')).toExist();
			expect(session.inputs('RoomPage')).toHaveLength(1);
			for (let tries = 0; tries < 3; tries += 1) {
				yield* session.wait('2 seconds');
				yield* session.answered;
			}
			expect(session.inputs('RoomPage')).toEqual([]);
			yield* session.follow(pageOf(quiet));
			yield* session.answered;
			yield* session.expect(shown('You do not have the right to see this room.')).toExist();
		})
	));

test('a hidden field has no column, no sort and no row on the page, and its address falls back', () =>
	run(
		Effect.gen(function* () {
			const { url, clientOf } = yield* startDemo(few);
			const session = yield* visit(url, {
				person: RECEPTION,
				url: '/rooms?sort=rate.desc&page_size=50'
			});
			yield* session.answered;
			expect(headers(session)).toEqual([
				'Name',
				'Open repairs',
				'Bookings held, last 7 days',
				'Capacity',
				'Intercom',
				'Type',
				'Longest booking',
				'Status',
				'Actions'
			]);
			expect(session.history.current().url).toBe('/rooms?page_size=50');
			expect(session.rows()[0]).toContain(byName[0]?.name);
			yield* session.expect(button('New room')).toBeAbsent();
			const items = yield* menuOf(session, quiet.name);
			expect(items.map(Locator.textOf)).toEqual(['Calendar link', WEBSITE, onlyItsLocation(quiet)]);
			yield* session.follow(pageOf(quiet));
			yield* session.answered;
			yield* session.expect(heading).toHaveText(quiet.name);
			yield* session.expect(shown('Coins per hour')).toBeAbsent();
			for (const name of ['Edit', 'Close room'])
				yield* session.expect(Locator.inside(actionsOnPage, button(name))).toBeAbsent();

			const reception = yield* clientOf(RECEPTION);
			const listing = { search: '', filters: {}, take: 25 } as const;
			const sorted = (by: 'name' | 'rate') => ({ ...listing, sort: { by, descending: false } });
			const refused = [
				yield* Effect.flip(reception.RoomPage({ ...sorted('rate'), after: null })),
				yield* Effect.flip(reception.RoomLastPage(sorted('rate')))
			];
			expect(refused).toMatchObject([
				{ _tag: 'FieldUnseen', field: 'rate' },
				{ _tag: 'FieldUnseen', field: 'rate' }
			]);
			const { entries } = yield* reception.RoomPage({ ...sorted('name'), after: null });
			expect(entries.filter(({ record }) => 'rate' in record)).toEqual([]);
			expect(entries.map(({ withheld }) => withheld)).toEqual(entries.map(() => ['rate']));
		})
	));

test('after a cut connection the page shows a change back to the value it opened with', () =>
	run(
		Effect.gen(function* () {
			const { url, client, cut, restore } = yield* startDemo(few);
			const room = pageOf(quiet);
			const session = yield* visit(url, { person: OFFICE, url: room });
			yield* session.answered;
			yield* session.streamed;
			const capacity = Locator.inside(Locator.tag('dl'), Locator.tag('dd'));
			const first = () => session.root.all(capacity).map(Locator.textOf)[0];
			expect(first()).toBe(`${quiet.capacity}`);
			yield* session.click(button('Edit'));
			yield* session.answered;
			yield* session.type(input('Capacity'), '444');
			yield* session.click(button('Save'));
			yield* session.answered;
			yield* session.streamed;
			expect(first()).toBe('444');
			const watched = session.watched.length;
			yield* cut;
			yield* restore;
			yield* client.ChangeRoom({ roomId: quiet.id, changes: { capacity: quiet.capacity } });
			yield* session.wait('2 seconds');
			yield* session.streamed;
			yield* session.streamed;
			expect(session.watched.length).toBeGreaterThan(watched);
			expect(first()).toBe(`${quiet.capacity}`);
		})
	));

test('a booking links to its room, and the change of one leaves the other alone', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const [booking] = few.bookings;
			const room = set.rooms.find(({ id }) => id === booking?.roomId);
			expect(room?.id).toBe(booking?.id);
			const session = yield* visit(url, { person: OFFICE, url: `/bookings/${booking?.id}` });
			yield* session.answered;
			yield* session
				.expect(link(room?.name ?? ''))
				.toHaveAttribute('href', `/rooms/${booking?.roomId}`);
			yield* session.follow(`/rooms/${booking?.roomId}`);
			yield* session.answered;
			yield* session.click(button('Edit'));
			yield* session.type(input('Name'), 'Attic');
			yield* session.hold(['BookingRecord', 'BookingPage']);
			yield* session.click(button('Save'));
			yield* session.progressed;
			yield* session.follow(`/bookings/${booking?.id}`);
			yield* session.progressed;
			const badge = Locator.attr('data-slot', 'badge');
			yield* session.expect(heading).toHaveText(booking?.code ?? '');
			yield* session.expect(badge).toHaveText('Confirmed');
			yield* session.answered;
			yield* session.expect(link('Attic')).toExist();
			yield* session.follow('/bookings');
			yield* session.answered;
			expect(session.rowOf(booking?.id ?? '')).toContain('Attic');
		})
	));
