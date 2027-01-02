import * as Effect from 'effect/Effect';
import { HtmlLocator } from 'effect/ui/html/testing';
import type { Locator } from 'effect/ui/testing';
import { expect, test } from 'vitest';
import { button, surface, visit } from './testing/app.ts';
import { within } from './testing/forms.ts';
import { openVenue } from './testing/venue.ts';

const name = within(HtmlLocator.label('Name'));
const place = within(HtmlLocator.role('combobox', { name: /^Location/ }));
const alert = within(HtmlLocator.role('alert'));
const option = (name: string) => HtmlLocator.role('option', { name });
const TAKEN = 'This name is taken in this location.';

const open = (url: string) =>
	Effect.gen(function* () {
		const venue = yield* openVenue;
		yield* venue.addLocation('annex', 'Annex');
		yield* venue.addLocation('loft', 'Loft');
		yield* venue.addRoom('a', 'Hall', 'annex');
		yield* venue.addRoom('b', 'Hall', 'loft');
		const session = yield* visit('', {
			url,
			person: venue.idOf('office'),
			views: venue.views,
			measured: true
		});
		yield* session.answered;
		const press = (at: Locator.Locator) => Effect.andThen(session.click(at), session.answered);
		const choose = (at: Locator.Locator, name: string) =>
			Effect.andThen(press(at), press(option(name)));
		const roomOf = (id: string) =>
			Effect.map(venue.client.RoomDetails({ id }), (found) => found?.record);
		return { ...venue, ...session, press, choose, roomOf };
	});

test('a room with the name of another one in its location reads so at the name', () =>
	Effect.gen(function* () {
		const page = yield* open('/rooms/new');
		yield* page.type(name, 'hall');
		yield* page.type(within(HtmlLocator.label('Seats')), '4');
		yield* page.choose(place, 'Annex');
		yield* page.press(within(button('Create room')));
		yield* page.expect(alert).toHaveText(TAKEN);
		yield* page.expect(name).toHaveAttribute('aria-invalid', 'true');
		yield* page.addLocation('pier', 'Pier');
		yield* page.choose(place, 'Pier');
		yield* page.press(within(button('Create room')));
		yield* page.expect(surface).toBeAbsent();
	}).pipe(Effect.scoped, Effect.runPromise));

test('a room that moves into the location of its namesake stays, and the form says why', () =>
	Effect.gen(function* () {
		const page = yield* open('/rooms/b/edit');
		yield* page.choose(place, 'Annex');
		yield* page.press(within(button('Save')));
		yield* page.expect(alert).toHaveText(TAKEN);
		yield* page.expect(name).toHaveAttribute('aria-invalid', 'true');
		expect(yield* page.roomOf('b')).toMatchObject({ locationId: 'loft', revision: 1 });
	}).pipe(Effect.scoped, Effect.runPromise));

test('a copy keeps both, and the person changes one of them', () =>
	Effect.gen(function* () {
		const page = yield* open('/rooms/new?copy-of=a');
		yield* page.expect(name).toHaveValue('Hall');
		yield* page.expect(place).toHaveText('Annex');
		yield* page.press(within(button('Create room')));
		yield* page.expect(alert).toHaveText(TAKEN);
	}).pipe(Effect.scoped, Effect.runPromise));
