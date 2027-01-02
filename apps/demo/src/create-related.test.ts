import { setTimeout as pause } from 'node:timers/promises';
import * as Effect from 'effect/Effect';
import * as Latch from 'effect/Latch';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { beforeAll, expect, test } from 'vitest';
import { button, visit } from './testing/app.ts';
import { pdf, placeFor, stubUploads } from './testing/uploads.ts';
import { openVenue, type Role } from './testing/venue.ts';

const dialog = (name: string) => HtmlLocator.role('dialog', { name });
const inside = (name: string, locator: Parameters<typeof Locator.inside>[1]) =>
	Locator.inside(dialog(name), locator);
const label = HtmlLocator.label;
const field = (name: string) =>
	HtmlLocator.role('combobox', { name: new RegExp(`^${name}( \\(optional\\))?$`) });
const popup = Locator.make('the open popup', (root) =>
	Locator.elements(root).filter(
		(node) => node.attrs?.['popover'] !== undefined && HtmlLocator.popoverState(node) === 'open'
	)
);
const option = (name: string | RegExp) =>
	Locator.inside(popup, HtmlLocator.role('option', { name }));
const alert = HtmlLocator.role('alert');

const ROOM = 'New room';
const SPONSOR = 'New sponsor';
const EVENT = 'New event';
const LOCATION = 'New location';
const NEW = /^New /;

const open = (
	url: string,
	{
		role = 'office',
		has = []
	}: {
		readonly role?: Role;
		readonly has?: ReadonlyArray<readonly [id: string, name: string, secret?: boolean]>;
	} = {}
) =>
	Effect.gen(function* () {
		const venue = yield* openVenue;
		yield* Effect.forEach([['annex', 'North Annex'] as const, ...has], (each) =>
			venue.addLocation(...each)
		);
		const session = yield* visit('', { url, person: venue.idOf(role), views: venue.views });
		yield* session.answered;
		const press = (locator: Parameters<typeof session.click>[0]) =>
			Effect.andThen(session.click(locator), session.answered);
		const search = Effect.fn(function* (picker: Locator.Locator, title: string, text: string) {
			yield* session.click(picker);
			yield* session.type(
				title === '' ? picker : Locator.inside(popup, label(`Search ${title}`)),
				text
			);
			yield* session.wait('300 millis');
			yield* session.answered;
		});
		const ask = Effect.fn(function* (picker: Locator.Locator, one: string, text: string) {
			yield* search(picker, one === 'sponsor' ? '' : one, text);
			yield* press(option(`New ${one} “${text}”`));
		});
		const rooms = Effect.map(
			venue.client.RoomPage({
				search: '',
				filters: {},
				sort: { by: 'id', descending: false },
				take: 25,
				after: null
			}),
			({ entries }) => entries.map(({ record }) => record)
		);
		return { ...venue, ...session, rooms, press, hold: session.press, search, ask };
	});

beforeAll(() =>
	Effect.gen(function* () {
		const page = yield* open('/rooms/new');
		yield* page.click(inside(ROOM, field('Location')));
		while (page.root.all(option('New location')).length === 0) {
			yield* Effect.promise(() => pause(20));
			yield* page.settled;
		}
	}).pipe(Effect.scoped, Effect.runPromise)
);

const name = inside(LOCATION, label('Name'));
const create = inside(LOCATION, button('Create location'));

test('a missing location is created on the way, and the room keeps what was typed', () =>
	Effect.gen(function* () {
		const page = yield* open('/rooms/new');
		const [title, location] = [inside(ROOM, label('Name')), inside(ROOM, field('Location'))];
		yield* page.type(title, 'Studio');
		yield* page.type(inside(ROOM, label('Seats')), '12');
		yield* page.ask(location, 'location', 'Harbour');
		yield* page.expect(name).toHaveValue('Harbour');
		yield* page.expect(inside(LOCATION, label('Create another'))).toBeAbsent();
		yield* page.press(create);
		yield* page.expect(dialog(LOCATION)).toBeAbsent();
		yield* page.expect(location).toHaveText('Harbour');
		yield* page.expect(title).toHaveValue('Studio');
		yield* page.expect(Locator.text('Created. It stays, even if you cancel this room.')).toExist();
		expect(page.sent).toHaveLength(1);

		yield* page.press(inside(ROOM, button('Create room')));
		const [made] = page.sent as ReadonlyArray<{ readonly input: { readonly id: string } }>;
		expect(yield* page.rooms).toMatchObject([{ name: 'Studio', locationId: made?.input.id }]);
	}).pipe(Effect.scoped, Effect.runPromise));

test('Ctrl S creates the location alone, and then the room', () =>
	Effect.gen(function* () {
		const page = yield* open('/rooms/new');
		const save = Effect.andThen(page.hold('s', { code: 'KeyS', ctrl: true }), page.answered);
		yield* page.type(inside(ROOM, label('Name')), 'Studio');
		yield* page.type(inside(ROOM, label('Seats')), '12');
		yield* page.ask(inside(ROOM, field('Location')), 'location', 'Harbour');
		yield* save;
		yield* page.expect(dialog(LOCATION)).toBeAbsent();
		yield* page.expect(inside(ROOM, field('Location'))).toHaveText('Harbour');
		yield* page.expect(alert).toBeAbsent();
		expect(yield* page.rooms).toEqual([]);
		yield* save;
		yield* page.expect(dialog(ROOM)).toBeAbsent();
		const [made] = page.sent as ReadonlyArray<{ readonly input: { readonly id: string } }>;
		expect(yield* page.rooms).toMatchObject([{ name: 'Studio', locationId: made?.input.id }]);
	}).pipe(Effect.scoped, Effect.runPromise));

test('Ctrl S creates the room after a person cancelled the new location', () =>
	Effect.gen(function* () {
		const page = yield* open('/rooms/new');
		yield* page.type(inside(ROOM, label('Name')), 'Studio');
		yield* page.type(inside(ROOM, label('Seats')), '12');
		yield* page.ask(inside(ROOM, field('Location')), 'location', 'Harbour');
		yield* page.press(inside(LOCATION, button('Cancel')));
		yield* page.press(button('Discard'));
		yield* page.expect(dialog(LOCATION)).toBeAbsent();
		yield* page.hold('s', { code: 'KeyS', ctrl: true });
		yield* page.answered;
		yield* page.expect(dialog(ROOM)).toBeAbsent();
		expect(yield* page.rooms).toMatchObject([{ name: 'Studio', locationId: null }]);
	}).pipe(Effect.scoped, Effect.runPromise));

test('the first of all rows wins, and the last row creates without a name', () =>
	Effect.gen(function* () {
		const page = yield* open('/rooms/new');
		yield* page.search(inside(ROOM, field('Location')), 'location', 'north');
		yield* page.expect(option('North Annex')).toHaveAttribute('data-highlighted', '');
		yield* page.expect(option('New location “north”')).toExist();
		yield* page.type(Locator.inside(popup, label('Search location')), 'Harbour ');
		yield* page.expect(option('New location “Harbour”')).toHaveAttribute('data-highlighted', '');
		yield* page.type(Locator.inside(popup, label('Search location')), '');
		yield* page.settled;
		yield* page.press(option('New location'));
		yield* page.expect(name).toHaveValue('');
	}).pipe(Effect.scoped, Effect.runPromise));

test('a refused name stays in the second form, and the first form hears nothing', () =>
	Effect.gen(function* () {
		const page = yield* open('/rooms/new');
		yield* page.search(inside(ROOM, field('Location')), 'location', '');
		yield* page.press(option('New location'));
		yield* page.press(create);
		yield* page.expect(inside(LOCATION, alert)).toHaveText('Enter a name.');
		yield* page.expect(inside(ROOM, alert)).toBeAbsent();
		expect(page.sent).toEqual([]);
	}).pipe(Effect.scoped, Effect.runPromise));

test('a slow answer sends one command, and Enter counts as one press', () =>
	Effect.gen(function* () {
		const page = yield* open('/rooms/new');
		yield* page.ask(inside(ROOM, field('Location')), 'location', 'Harbour');
		yield* Latch.close(page.gates.creates);
		yield* page.submit(name);
		yield* page.settled;
		yield* page.submit(name);
		yield* page.click(create);
		yield* page.play.expectIgnored();
		yield* page.settled;
		expect(page.sent).toHaveLength(1);
		yield* page.expect(inside(ROOM, field('Location'))).toHaveText('Choose a location');
		yield* Latch.open(page.gates.creates);
		yield* page.answered;
		yield* page.expect(inside(ROOM, field('Location'))).toHaveText('Harbour');
		expect(page.sent).toHaveLength(1);
	}).pipe(Effect.scoped, Effect.runPromise));

test('the second person reads who was faster and takes that location with one press', () =>
	Effect.gen(function* () {
		const page = yield* open('/rooms/new');
		yield* page.ask(inside(ROOM, field('Location')), 'location', 'Harbour');
		yield* page.addLocation('port', 'Harbour');
		yield* page.press(create);
		yield* page.expect(inside(LOCATION, alert)).toHaveText(/Harbour exists already\./);
		yield* page.expect(name).toHaveAttribute('aria-invalid', 'true');
		yield* page
			.expect(inside(LOCATION, HtmlLocator.role('button', { name: /^Keep / })))
			.toBeAbsent();
		yield* page.expect(inside(ROOM, alert)).toBeAbsent();
		yield* page.press(inside(LOCATION, button('Use Harbour')));
		yield* page.expect(dialog(LOCATION)).toBeAbsent();
		yield* page.expect(inside(ROOM, field('Location'))).toHaveText('Harbour');
		yield* page.expect(Locator.text('It stays', { exact: false })).toBeAbsent();
	}).pipe(Effect.scoped, Effect.runPromise));

test('a taken name of a hidden location shows no name and no way to it', () =>
	Effect.gen(function* () {
		const page = yield* open('/rooms/new', {
			role: 'reception',
			has: [['vault', 'Vault Nine', true]]
		});
		yield* page.ask(inside(ROOM, field('Location')), 'location', 'vault nine');
		yield* page.press(create);
		yield* page.expect(inside(LOCATION, alert)).toHaveText('This name is taken.');
		yield* page.settled;
		yield* page.expect(Locator.text('Vault Nine', { exact: false })).toBeAbsent();
		yield* page.expect(HtmlLocator.role('button', { name: /^Use / })).toBeAbsent();
		yield* page.expect(dialog(LOCATION)).toExist();
	}).pipe(Effect.scoped, Effect.runPromise));

test('the name of an archived location is refused, and only who may see it reads why', () =>
	Effect.gen(function* () {
		const has = [
			['port', 'Harbour'],
			['vault', 'Vault Nine', true]
		] as const;
		for (const [role, typed, text] of [
			['office', 'harbour', 'An archived location has this name.'],
			['reception', 'vault nine', 'This name is taken.']
		] as const) {
			const page = yield* open('/rooms/new', { role, has });
			for (const [id] of has) yield* page.client.ArchiveLocation({ id });
			yield* page.ask(inside(ROOM, field('Location')), 'location', typed);
			yield* page.press(create);
			yield* page.expect(inside(LOCATION, alert)).toHaveText(text);
			yield* page.settled;
			yield* page.expect(HtmlLocator.role('button', { name: /^Use / })).toBeAbsent();
		}
	}).pipe(Effect.scoped, Effect.runPromise));

test('a name that nobody can look up yet keeps the form, and the next press saves it', () =>
	Effect.gen(function* () {
		const page = yield* open('/rooms/new');
		yield* page.ask(inside(ROOM, field('Location')), 'location', 'Harbour');
		yield* Latch.close(page.gates.full);
		yield* page.press(create);
		yield* page
			.expect(inside(LOCATION, alert))
			.toHaveText('The list of locations is still being filled. Try again in a few minutes.');
		yield* page.expect(name).toHaveValue('Harbour');
		yield* Latch.open(page.gates.full);
		yield* page.press(create);
		yield* page.expect(dialog(LOCATION)).toBeAbsent();
		yield* page.expect(inside(ROOM, field('Location'))).toHaveText('Harbour');
	}).pipe(Effect.scoped, Effect.runPromise));

test('a copy of a location leaves the name to the person, and the page names a taken one', () =>
	Effect.gen(function* () {
		const has = [['vault', 'Vault Nine', true]] as const;
		const page = yield* open('/locations/new?copy-of=vault', { has });
		yield* page.expect(HtmlLocator.role('checkbox', { name: 'Secret' })).toBeChecked();
		yield* page.expect(name).toHaveValue('');
		yield* page.type(name, 'Vault Nine');
		yield* page.press(create);
		yield* page.expect(inside(LOCATION, alert)).toHaveText('This name is taken.');
	}).pipe(Effect.scoped, Effect.runPromise));

test('a location that does not fit the room leaves the field empty and says so', () =>
	Effect.gen(function* () {
		const page = yield* open('/rooms/new');
		yield* page.ask(inside(ROOM, field('Location')), 'location', 'Vault');
		yield* page.press(inside(LOCATION, HtmlLocator.role('checkbox', { name: 'Secret' })));
		yield* page.press(create);
		yield* page.expect(dialog(LOCATION)).toBeAbsent();
		yield* page.expect(inside(ROOM, field('Location'))).toHaveText('Choose a location');
		yield* page
			.expect(Locator.text('The location exists, and you cannot choose it here.'))
			.toExist();
	}).pipe(Effect.scoped, Effect.runPromise));

test('a person who may choose but not create reads that, and finds no way to a form', () =>
	Effect.gen(function* () {
		const page = yield* open('/events/new', { role: 'caretaker' });
		yield* page.search(inside(EVENT, field('Location')), 'location', 'Harbour');
		yield* page
			.expect(Locator.text('You can choose a location, but not create one.', { exact: false }))
			.toExist();
		yield* page.expect(option(NEW)).toBeAbsent();
	}).pipe(Effect.scoped, Effect.runPromise));

test('the server refuses a person who lost the right with the second form open', () =>
	Effect.gen(function* () {
		const page = yield* open('/rooms/new', { role: 'reception' });
		yield* page.ask(inside(ROOM, field('Location')), 'location', 'Harbour');
		yield* page.rank('reception', 'caretaker');
		yield* page.press(create);
		yield* page
			.expect(inside(LOCATION, alert))
			.toHaveText('The location was not savedYou do not have the right to do this.');
		yield* page.expect(name).toHaveValue('Harbour');
		expect(yield* page.client.LocationCount({ search: '', filters: {} })).toBe(1);
	}).pipe(Effect.scoped, Effect.runPromise));

test('a reference with create: false has no such row, and its neighbour has one', () =>
	Effect.gen(function* () {
		const page = yield* open('/events/new');
		yield* page.click(field('Location for rain'));
		yield* page.expect(option('North Annex')).toExist();
		yield* page.expect(option(NEW)).toBeAbsent();
		yield* page.press(option('North Annex'));
		yield* page.click(field('Location'));
		yield* page.expect(option('New location')).toExist();
	}).pipe(Effect.scoped, Effect.runPromise));

test('three forms stand on each other, and the third has no way to a fourth', () =>
	Effect.gen(function* () {
		const page = yield* open('/events/new');
		yield* page.ask(inside(EVENT, field('Sponsors')), 'sponsor', 'Acme');
		yield* page.ask(inside(SPONSOR, field('Room')), 'room', 'Hall');
		yield* page.expect(inside(ROOM, label('Name'))).toHaveValue('Hall');
		yield* page.click(inside(ROOM, field('Location')));
		yield* page.expect(option('North Annex')).toExist();
		yield* page.expect(option(NEW)).toBeAbsent();
	}).pipe(Effect.scoped, Effect.runPromise));

test('a taken ID leads to the sponsor that has it', () =>
	Effect.gen(function* () {
		const page = yield* open('/events/new');
		yield* page.ask(inside(EVENT, field('Sponsors')), 'sponsor', 'Acme');
		const made = yield* page.client.CreateSponsor({
			id: 'acme',
			name: 'Acme Ltd',
			roomId: null,
			partnerId: null
		});
		yield* page.client.SponsorDetails({ id: 'acme' }, { atLeast: made.commits });
		yield* page.type(inside(SPONSOR, label('ID (optional)')), 'acme');
		yield* page.press(inside(SPONSOR, button('Create sponsor')));
		yield* page.press(inside(SPONSOR, button('Use Acme Ltd')));
		yield* page.expect(dialog(SPONSOR)).toBeAbsent();
		yield* page.expect(Locator.text('Acme Ltd')).toExist();
	}).pipe(Effect.scoped, Effect.runPromise));

test('a part of a record gets its new location, and its sibling stays empty', () =>
	Effect.gen(function* () {
		const page = yield* open('/events/new');
		yield* page.press(button('Add talk'));
		const inPart = Locator.and(field('Location'), Locator.attr('id', /-talks-.*-locationId$/));
		const ofEvent = Locator.and(field('Location'), Locator.not(inPart));
		yield* page.ask(inPart, 'location', 'Harbour');
		yield* page.press(create);
		yield* page.expect(ofEvent).toHaveText('Choose a location');
		yield* page.expect(inPart).toHaveText('Harbour');
		yield* page.expect(Locator.text('Created. It stays, even if you cancel this event.')).toExist();
	}).pipe(Effect.scoped, Effect.runPromise));

test('an action gets the way to a new location as well', () =>
	Effect.gen(function* () {
		const page = yield* open('/rooms');
		yield* page.addEvent('fair', 'Fair');
		yield* page.follow('/events/fair');
		yield* page.answered;
		yield* page.press(button('Move'));
		yield* page.ask(inside('Move Fair', field('Location')), 'location', 'Harbour');
		yield* page.press(create);
		yield* page.expect(inside('Move Fair', field('Location'))).toHaveText('Harbour');
		yield* page.expect(Locator.text('Created. It stays, even if you cancel this form.')).toExist();
		yield* page.press(inside('Move Fair', button('Move event')));
		const found = yield* page.client.EventDetails({ id: 'fair' });
		expect(found?.record.locationId).toEqual(expect.any(String));
	}).pipe(Effect.scoped, Effect.runPromise));

test('an upload goes on behind the second form, and the first form saves its file', () =>
	Effect.gen(function* () {
		const uploads = yield* stubUploads(() => Promise.resolve(200));
		const release = yield* uploads.hold;
		const page = yield* open('/rooms');
		yield* page.addEvent('fair', 'Fair');
		yield* page.follow('/events/fair/edit');
		yield* page.answered;
		const onItsWay = inside('Edit Fair', HtmlLocator.role('progressbar'));
		yield* page.drop(placeFor('Poster (optional)'), { files: [pdf('poster.pdf')] });
		yield* page.ask(inside('Edit Fair', field('Location')), 'location', 'Harbour');
		yield* page.expect(onItsWay).toExist();
		yield* page.press(create);
		yield* page.expect(inside('Edit Fair', field('Location'))).toHaveText('Harbour');
		yield* page.expect(onItsWay).toExist();
		expect(uploads.cut).toEqual([]);
		yield* release;
		yield* page.eventually(() => page.root.all(onItsWay).length === 0);
		yield* page.press(inside('Edit Fair', button('Save')));
		const found = yield* page.client.EventDetails({ id: 'fair' });
		expect(found?.record).toMatchObject({
			poster: { name: 'poster.pdf' },
			locationId: expect.any(String)
		});
	}).pipe(Effect.scoped, Effect.runPromise));

test('nobody leaves the page before the new location is chosen, and one command goes out', () =>
	Effect.gen(function* () {
		const page = yield* open('/rooms/new');
		yield* page.ask(inside(ROOM, field('Location')), 'location', 'Harbour');
		yield* Latch.close(page.gates.creates);
		yield* page.click(create);
		yield* page.follow('/sponsors');
		yield* page.expect(dialog(LOCATION)).toExist();
		yield* Latch.close(page.gates.choices);
		yield* Latch.open(page.gates.creates);
		yield* page.wait('1 second');
		yield* page.submit(name);
		yield* page.follow('/sponsors');
		yield* page.expect(dialog(LOCATION)).toExist();
		yield* Latch.open(page.gates.choices);
		yield* page.answered;
		yield* page.expect(dialog(LOCATION)).toBeAbsent();
		yield* page.expect(inside(ROOM, field('Location'))).toHaveText('Harbour');
		expect(page.sent).toHaveLength(1);
	}).pipe(Effect.scoped, Effect.runPromise));

test('a page that was left takes the second form and its note along', () =>
	Effect.gen(function* () {
		const page = yield* open('/rooms/new');
		const hidden = 'The location exists, and you cannot choose it here.';
		yield* page.ask(inside(ROOM, field('Location')), 'location', 'Vault');
		yield* page.press(inside(LOCATION, HtmlLocator.role('checkbox', { name: 'Secret' })));
		yield* page.press(create);
		yield* page.expect(Locator.text(hidden)).toExist();
		yield* page.search(inside(ROOM, field('Location')), 'location', '');
		yield* page.press(option('New location'));
		yield* page.expect(dialog(LOCATION)).toExist();
		yield* page.follow('/sponsors');
		yield* page.answered;
		yield* page.expect(dialog(LOCATION)).toBeAbsent();
		yield* page.follow('/rooms/new');
		yield* page.answered;
		yield* page.expect(dialog(ROOM)).toExist();
		yield* page.expect(dialog(LOCATION)).toBeAbsent();
		yield* page.expect(Locator.text(hidden, { exact: false })).toBeAbsent();
	}).pipe(Effect.scoped, Effect.runPromise));

test('a save that waits for an upload stops for the second form, and nothing typed is lost', () =>
	Effect.gen(function* () {
		const uploads = yield* stubUploads(() => Promise.resolve(200));
		const release = yield* uploads.hold;
		const page = yield* open('/rooms');
		yield* page.addEvent('fair', 'Fair');
		yield* page.follow('/events/fair/edit');
		yield* page.answered;
		const [fair, onItsWay] = [dialog('Edit Fair'), HtmlLocator.role('progressbar')];
		yield* page.drop(placeFor('Poster (optional)'), { files: [pdf('poster.pdf')] });
		yield* page.press(inside('Edit Fair', button('Save')));
		yield* page.ask(inside('Edit Fair', field('Location')), 'location', 'Harbour');
		yield* page.type(name, 'Harbour View');
		yield* release;
		yield* page.eventually(() => page.root.all(Locator.inside(fair, onItsWay)).length === 0);
		yield* page.answered;
		yield* page.expect(fair).toExist();
		yield* page.expect(name).toHaveValue('Harbour View');
		const found = yield* page.client.EventDetails({ id: 'fair' });
		expect(found?.record.poster).toBeNull();
	}).pipe(Effect.scoped, Effect.runPromise));

test('a list that never answers holds nobody, and the new location is chosen', () =>
	Effect.gen(function* () {
		const page = yield* open('/rooms/new');
		yield* page.ask(inside(ROOM, field('Location')), 'location', 'Harbour');
		yield* Latch.close(page.gates.choices);
		yield* page.click(create);
		yield* page.wait('2 seconds');
		yield* page.wait('2 seconds');
		yield* page.expect(dialog(LOCATION)).toExist();
		yield* page.expect(Locator.text('Sending it again.', { exact: false })).toBeAbsent();
		yield* page.wait('1 second');
		yield* page.expect(dialog(LOCATION)).toBeAbsent();
		yield* page.expect(inside(ROOM, field('Location'))).toHaveText('Harbour');
		expect(page.sent).toHaveLength(1);
	}).pipe(Effect.scoped, Effect.runPromise));

test('a taken name that was emptied asks for a name', () =>
	Effect.gen(function* () {
		const page = yield* open('/rooms/new');
		yield* page.ask(inside(ROOM, field('Location')), 'location', 'Harbour');
		yield* page.addLocation('port', 'Harbour');
		yield* page.press(create);
		yield* page.expect(inside(LOCATION, button('Use Harbour'))).toExist();
		yield* page.type(name, '');
		yield* page.press(create);
		yield* page.expect(inside(LOCATION, alert)).toHaveText('Enter a name.');
		yield* page.expect(inside(LOCATION, button('Use Harbour'))).toBeAbsent();
	}).pipe(Effect.scoped, Effect.runPromise));

const offices = (count: number) =>
	Array.from({ length: count }, (_, nth) => [`office-${nth}`, `${nth} Office`] as const);

test('a new location is chosen where more names match than the list shows', () =>
	Effect.gen(function* () {
		const page = yield* open('/rooms/new', { has: offices(55) });
		yield* page.ask(inside(ROOM, field('Location')), 'location', 'Office');
		yield* page.press(create);
		yield* page.expect(inside(ROOM, field('Location'))).toHaveText('Office');
		yield* page.expect(Locator.text('It stays', { exact: false })).toExist();
	}).pipe(Effect.scoped, Effect.runPromise));

test('a location that does not fit is told apart in a list longer than one answer', () =>
	Effect.gen(function* () {
		const page = yield* open('/rooms/new', { has: offices(55) });
		yield* page.ask(inside(ROOM, field('Location')), 'location', 'Vault');
		yield* page.press(inside(LOCATION, HtmlLocator.role('checkbox', { name: 'Secret' })));
		yield* page.press(create);
		yield* page.expect(inside(ROOM, field('Location'))).toHaveText('Choose a location');
		yield* page
			.expect(Locator.text('The location exists, and you cannot choose it here.'))
			.toExist();
	}).pipe(Effect.scoped, Effect.runPromise));

test('a name that is read late leaves the choice of a person alone', () =>
	Effect.gen(function* () {
		const page = yield* open('/rooms');
		const old = { id: 'old', name: 'Old Mill', roomId: null, partnerId: null };
		const { commits } = yield* page.client.CreateSponsor(old);
		yield* page.client.SponsorDetails({ id: 'old' }, { atLeast: commits });
		yield* page.follow('/sponsors/new');
		yield* page.answered;
		const partner = inside(SPONSOR, field('Partner'));
		const upper = (locator: Locator.Locator) => Locator.and(locator, Locator.attr('id', /NewForm/));
		yield* page.click(partner);
		yield* page.press(option('New sponsor'));
		yield* page.type(upper(label('ID (optional)')), 'acme');
		yield* page.type(upper(label('Name')), 'Acme Ltd');
		yield* Latch.close(page.gates.choices);
		yield* page.submit(upper(label('Name')));
		yield* page.wait('1 second');
		const cross = Locator.attr('aria-label', 'Close');
		yield* page.click(inside('Sponsor made', Locator.and(button('Close'), Locator.not(cross))));
		yield* page.wait('1 second');
		yield* page.click(partner);
		yield* page.click(option('Old Mill'));
		yield* Latch.open(page.gates.choices);
		yield* page.wait('5 seconds');
		yield* page.answered;
		yield* page.expect(partner).toHaveText('Old Mill');
	}).pipe(Effect.scoped, Effect.runPromise));
