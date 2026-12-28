import * as Effect from 'effect/Effect';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { expect, test } from 'vitest';
import { generateFixtures } from '../fixtures.ts';
import { button, surface, visit } from '../testing/app.ts';
import { startDemo } from '../testing/server.ts';

const { set, manifest } = Effect.runSync(generateFixtures(Date.UTC(2027, 0, 4, 12), 1000));
const { L1, L2, L3, L4, L5 } = manifest;

type Session = Effect.Success<ReturnType<typeof visit>>;

const name = HtmlLocator.label('Name');
const floor = HtmlLocator.label('Floor (optional)');
const alert = HtmlLocator.role('alert');
const shown = (text: string) => Locator.text(text);
const MAILS = ' (opens your mail app)';
const contactOf = (contact: string | null | undefined) => (contact ? `${contact}${MAILS}` : '-');
const rowOf = (id: string | undefined) => {
	const found = set.locations.find((location) => location.id === id);
	return `${found?.name}${found?.floor ?? '-'}${contactOf(found?.contact)}`;
};
const cells = (session: Session) => session.rows().map((row) => row.replace(/EditArchive$/, ''));

test('a person sorts the locations by floor, creates one and moves it to another floor', () =>
	Effect.gen(function* () {
		const { url } = yield* startDemo({ ...set, bookings: set.bookings.slice(0, 8) });
		const session = yield* visit(url, { url: '/locations' });
		yield* session.answered;
		yield* session.expect(shown('30 locations')).toExist();
		expect(cells(session)).toEqual(L1.locationIds.map(rowOf));

		yield* session.click(button('Floor'));
		yield* session.answered;
		expect(session.history.current().url).toBe('/locations?sort=floor.asc');
		expect(cells(session)).toEqual(L2.locationIds.map(rowOf));

		yield* session.follow('/locations');
		yield* session.answered;
		yield* session.click(button('New location'));
		yield* session.answered;
		yield* session.type(floor, L3.floor);
		yield* session.click(button('Create location'));
		expect(session.root.all(alert).map(Locator.textOf)).toEqual(['Enter a name.']);
		yield* session.expect(surface).toExist();

		yield* session.type(name, L4.name);
		yield* session.click(button('Create location'));
		yield* session.answered;
		yield* session.expect(surface).toBeAbsent();
		expect(cells(session)[0]).toBe(`${L4.name}${L4.floor}-`);

		yield* session.follow(`/locations/${L5.locationId}/edit`);
		yield* session.answered;
		yield* session.type(floor, L5.floor);
		yield* session.click(button('Save'));
		yield* session.answered;
		yield* session.follow('/locations');
		yield* session.answered;
		const { name: moved, contact } = set.locations.find(({ id }) => id === L5.locationId) ?? {};
		expect(cells(session)).toContain(`${moved}${L5.floor}${contactOf(contact)}`);
	}).pipe(Effect.scoped, Effect.runPromise));

test('a person sees the floor that they saved while the list still waits for its answer', () =>
	Effect.gen(function* () {
		const { url } = yield* startDemo({ ...set, bookings: set.bookings.slice(0, 8) });
		const session = yield* visit(url, { url: '/locations' });
		yield* session.answered;
		const id = L1.locationIds[0];
		const { name: moved, contact } = set.locations.find((location) => location.id === id) ?? {};
		yield* session.follow(`/locations/${id}/edit`);
		yield* session.answered;
		yield* session.type(floor, 'Attic');
		const late = yield* session.delayNext('LocationPage');
		yield* session.click(button('Save'));
		yield* session.until(late.caught);
		yield* session.expect(surface).toBeAbsent();
		expect(cells(session)[0]).toBe(`${moved}Attic${contactOf(contact)}`);
		yield* late.release;
		yield* session.answered;
		expect(cells(session)[0]).toBe(`${moved}Attic${contactOf(contact)}`);
	}).pipe(Effect.scoped, Effect.runPromise));

const few = { ...set, bookings: set.bookings.slice(0, 8) };
const RECEPTION = '10';
const slug = HtmlLocator.label('Slug (optional)');
const contact = HtmlLocator.label('Contact (optional)');
const doorSign = HtmlLocator.label('Door sign (json, optional)');
const change = button('Change the slug');
const readOnly = (target: Locator.Locator) => Locator.and(target, Locator.attr('readonly', ''));

test('a slug follows the name of a new location until a person types their own', () =>
	Effect.gen(function* () {
		const { url, client } = yield* startDemo(few);
		const session = yield* visit(url, { url: '/locations/new' });
		yield* session.answered;
		yield* session.type(name, 'Küche & Straße');
		yield* session.expect(slug).toHaveValue('kuche-strasse');
		yield* session.type(name, '会議室');
		yield* session.expect(slug).toHaveValue('');
		yield* session.type(name, 'Quiet corner');
		yield* session.type(slug, 'Quiet');
		yield* session.type(name, 'Quiet corner upstairs');
		yield* session.expect(slug).toHaveValue('Quiet');
		yield* session.click(button('Create location'));
		yield* session.answered;
		expect(session.root.all(alert).map(Locator.textOf)).toEqual([
			'Use small letters from a to z, digits and single hyphens.'
		]);
		yield* session.type(slug, 'quiet');
		yield* session.type(contact, 'desk');
		yield* session.click(button('Create location'));
		yield* session.answered;
		expect(session.root.all(alert).map(Locator.textOf)).toEqual([
			'Enter an email address, such as name@example.com.'
		]);
		yield* session.type(contact, ' desk@northwharf.example ');
		yield* session.click(button('Create location'));
		yield* session.answered;
		yield* session.expect(surface).toBeAbsent();
		const { entries } = yield* client.LocationPage({
			search: 'Quiet corner upstairs',
			filters: {},
			sort: { by: 'name', descending: false },
			take: 25,
			after: null
		});
		expect(entries.map(({ record }) => record)).toMatchObject([
			{ slug: 'quiet', contact: 'desk@northwharf.example', doorSign: '' }
		]);
	}).pipe(Effect.scoped, Effect.runPromise));

test('a stored slug stays when the name changes, and a person opens it with a button', () =>
	Effect.gen(function* () {
		const { url, client } = yield* startDemo(few);
		const session = yield* visit(url, { url: '/locations/1/edit' });
		yield* session.answered;
		const stored = Effect.map(client.LocationDetails({ id: '1' }), (found) => found?.record.slug);
		yield* session.type(name, 'Big Kitchen');
		yield* session.expect(readOnly(slug)).toHaveValue('amber-kitchen');
		yield* session.click(button('Save'));
		yield* session.answered;
		expect(yield* stored).toBe('amber-kitchen');

		yield* session.follow('/locations/1/edit');
		yield* session.answered;
		yield* session.click(change);
		yield* session.expect(readOnly(slug)).toBeAbsent();
		yield* session.type(slug, 'big-kitchen');
		yield* session.click(button('Save'));
		yield* session.answered;
		expect(yield* stored).toBe('big-kitchen');

		yield* session.follow('/locations/1/edit');
		yield* session.answered;
		yield* session.click(change);
		yield* session.type(slug, '');
		yield* session.click(button('Save'));
		yield* session.answered;
		yield* session.follow('/locations/1/edit');
		yield* session.answered;
		yield* session.type(name, 'Small Kitchen');
		yield* session.expect(slug).toHaveValue('');
		yield* session.click(button('Save'));
		yield* session.answered;
		expect(yield* stored).toBeNull();
	}).pipe(Effect.scoped, Effect.runPromise));

test('the reception reads the code of a door sign, and only the office changes it', () =>
	Effect.gen(function* () {
		const { url, client } = yield* startDemo(few);
		const code = set.locations[0]?.doorSign ?? '';
		const page = yield* visit(url, { url: '/locations/1', person: RECEPTION });
		yield* page.answered;
		const [shown] = page.root.all(Locator.tag('code')).map(Locator.textOf);
		expect(shown).toBe(code);
		yield* page.follow('/locations/1/edit');
		yield* page.answered;
		const closed = HtmlLocator.label('Door sign (json)');
		yield* page.expect(readOnly(closed)).toHaveValue(code);

		const office = yield* visit(url, { url: '/locations/1/edit' });
		yield* office.answered;
		yield* office.type(doorSign, '  {\n}\n');
		yield* office.click(button('Save'));
		yield* office.answered;
		const found = yield* client.LocationDetails({ id: '1' });
		expect(found?.record.doorSign).toBe('  {\n}\n');
	}).pipe(Effect.scoped, Effect.runPromise));
